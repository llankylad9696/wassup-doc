import os from "node:os";

const PROVIDER_BOUND_RESOURCES = new Set([
  "network-retrieval",
  "cheap-llm-text",
  "image-triage",
  "image-generation",
  "premium-model",
]);
const LOCAL_VISION_RESOURCES = new Set(["local-cpu-vision", "local-intel-gpu-vision", "local-vlm"]);

/**
 * Local CPU count is a useful safety ceiling for work that actually burns local CPU. It is not a
 * valid concurrency limit for provider-bound work: a 2-vCPU GitHub runner (and many lightweight
 * production hosts) can safely keep several remote LLM/HTTP requests in flight. The old universal
 * `cpus/2` cap silently serialized cheap-LLM DAGs to one request on those machines.
 */
export function machineConcurrencyLimit(resourceClass = "cpu-light") {
  if (PROVIDER_BOUND_RESOURCES.has(resourceClass)) return Infinity;
  if (resourceClass === "local-vlm") return 1;
  if (LOCAL_VISION_RESOURCES.has(resourceClass)) return Math.max(1, Math.min(2, os.availableParallelism?.() || os.cpus()?.length || 1));
  const cpus = Math.max(1, os.availableParallelism?.() || os.cpus()?.length || 1);
  if (resourceClass === "heavy-ffmpeg-render") return Math.max(1, Math.floor(cpus / 2));
  return cpus;
}

function positiveIntegerOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.max(1, Math.floor(number)) : fallback;
}

function capacityOrZero(value) {
  if (value == null) return Infinity;
  const number = Number(value);
  if (number === Infinity) return Infinity;
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.floor(number));
}

export function resourceLimit(resourceClass, policy, requested) {
  const configuredRaw = policy?.routing?.maxParallelByResource?.[resourceClass];
  const configured = positiveIntegerOr(configuredRaw, 1);
  // Omitted means "use policy/machine ceiling". An explicit zero/malformed request is not an
  // alias for infinity; fail toward the scheduler's minimum bounded lane instead.
  const requestedCeiling = requested == null ? Infinity : positiveIntegerOr(requested, 1);
  return Math.max(1, Math.min(requestedCeiling, configured, machineConcurrencyLimit(resourceClass)));
}

export function effectiveConcurrency({
  resourceClass = "cpu-light",
  policy,
  requested,
  readyTasks = Infinity,
  providerConcurrency = Infinity,
  remainingRequests = Infinity,
  remainingTokens = Infinity,
  estimatedTokensPerTask = 0,
} = {}) {
  const estimateRaw = estimatedTokensPerTask;
  const estimate = Number(estimateRaw);
  let tokens = Infinity;
  if (estimateRaw != null && estimateRaw !== 0 && estimateRaw !== "0") {
    tokens = Number.isFinite(estimate) && estimate > 0
      ? Math.floor(capacityOrZero(remainingTokens) / estimate)
      : 0;
  }
  return Math.max(0, Math.min(
    resourceLimit(resourceClass, policy, requested),
    capacityOrZero(readyTasks),
    capacityOrZero(providerConcurrency),
    capacityOrZero(remainingRequests),
    tokens,
  ));
}

function validateDag(tasks) {
  if (!Array.isArray(tasks)) throw new Error("worker DAG tasks must be an array");
  const ids = new Set();
  for (const task of tasks) {
    const id = task?.taskId;
    if (typeof id !== "string" || !id.trim()) throw new Error("worker DAG task is missing string taskId");
    if (ids.has(id)) throw new Error(`worker DAG contains duplicate taskId ${id}`);
    if (task.dependencies != null && !Array.isArray(task.dependencies))
      throw new Error(`worker DAG task ${id} dependencies must be an array`);
    ids.add(id);
  }

  const indegree = new Map([...ids].map(id => [id, 0]));
  const children = new Map([...ids].map(id => [id, []]));
  for (const task of tasks) {
    for (const dependency of task.dependencies || []) {
      if (dependency === task.taskId) throw new Error(`worker DAG task ${task.taskId} depends on itself`);
      if (!ids.has(dependency)) throw new Error(`worker DAG task ${task.taskId} depends on missing task ${dependency}`);
      indegree.set(task.taskId, indegree.get(task.taskId) + 1);
      children.get(dependency).push(task.taskId);
    }
  }

  // Reject cycles before any worker, reservation, provider call, or cache mutation can start.
  const queue = [...ids].filter(id => indegree.get(id) === 0).sort();
  let visited = 0;
  while (queue.length) {
    const id = queue.shift();
    visited += 1;
    for (const child of children.get(id)) {
      const next = indegree.get(child) - 1;
      indegree.set(child, next);
      if (next === 0) {
        queue.push(child);
        queue.sort();
      }
    }
  }
  if (visited !== ids.size) {
    const cycle = [...ids].filter(id => indegree.get(id) > 0).sort();
    throw new Error(`worker DAG contains dependency cycle involving ${cycle.join(", ")}`);
  }
}

function failureRecord(task, error, phase = "run") {
  return {
    taskId: task.taskId,
    phase,
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
    code: error && typeof error === "object" && "code" in error ? error.code ?? null : null,
  };
}

function latestDate(values) {
  const parsed = values.map(value => Date.parse(value || "")).filter(Number.isFinite);
  return parsed.length ? new Date(Math.max(...parsed)).toISOString() : null;
}

function propagateDeferredDependencies(rows, deferred) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of rows.values()) {
      if (task.status !== "pending") continue;
      const blocked = (task.dependencies || []).map(id => rows.get(id)).filter(parent => parent?.status === "deferred");
      if (!blocked.length) continue;
      task.status = "deferred";
      const parentRows = deferred.filter(row => blocked.some(parent => parent.taskId === row.taskId));
      deferred.push({
        taskId: task.taskId,
        nextEligibleAt: latestDate(parentRows.map(row => row.nextEligibleAt)),
        reason: `dependency deferred: ${blocked.map(parent => parent.taskId).sort().join(", ")}`,
      });
      changed = true;
    }
  }
}

export async function runWorkerDag({
  tasks,
  runTask,
  reduce,
  policy,
  resourceClass = "cpu-light",
  quota,
  reserve,
  release,
  wake = () => {},
} = {}) {
  validateDag(tasks);
  if (typeof runTask !== "function") throw new Error("worker DAG requires runTask");

  const rows = new Map(tasks.map(task => [task.taskId, {...task, status: "pending"}]));
  const running = new Set();
  const outputs = new Map();
  const deferred = [];
  const failures = [];
  const failureErrors = [];

  const markFailure = (task, error, phase) => {
    task.status = "failed";
    outputs.delete(task.taskId);
    const normalized = error instanceof Error ? error : new Error(String(error));
    failures.push(failureRecord(task, normalized, phase));
    failureErrors.push(normalized);
  };

  while ([...rows.values()].some(task => !["done", "deferred", "failed"].includes(task.status))) {
    // Once any worker/control-plane operation fails we stop launching new work, but we do not
    // return while already-started workers are still running. Returning early can orphan provider
    // calls behind the caller, consuming quota or mutating caches after the stage reported failure.
    if (failures.length) {
      if (running.size) {
        await Promise.race(running);
        continue;
      }
      break;
    }

    const ready = [...rows.values()].filter(task =>
      task.status === "pending" && (task.dependencies || []).every(id => rows.get(id)?.status === "done")
    );

    if (!ready.length && !running.size) {
      if (deferred.length) {
        propagateDeferredDependencies(rows, deferred);
        const unresolved = [...rows.values()].filter(task => task.status === "pending");
        if (!unresolved.length) {
          // Independent work may have drained after another branch was already deferred. Emit the
          // wake handoff here as well as in the immediate-all-deferred path below; otherwise the
          // scheduler can finish useful sibling work and then silently lose the provider wake.
          wake(deferred);
          break;
        }
      }
      throw new Error("worker DAG is blocked by unresolved dependency state");
    }

    while (ready.length && !failures.length) {
      const task = ready[0];
      let quotaState = {};
      if (typeof quota === "function") {
        try {
          quotaState = quota(task);
          if (!quotaState || typeof quotaState !== "object" || Array.isArray(quotaState))
            throw new Error("quota callback returned a non-object state");
        } catch (error) {
          ready.shift();
          markFailure(task, error, "quota");
          break;
        }
      }

      const cap = effectiveConcurrency({
        resourceClass,
        policy,
        requested: quotaState.requested,
        readyTasks: ready.length + running.size,
        providerConcurrency: quotaState.providerConcurrency,
        remainingRequests: quotaState.remainingRequests,
        remainingTokens: quotaState.remainingTokens,
        estimatedTokensPerTask: quotaState.estimatedTokensPerTask,
      });

      if (cap <= running.size) {
        if (cap === 0 && quotaState.authoritative) {
          task.status = "deferred";
          deferred.push({
            taskId: task.taskId,
            nextEligibleAt: quotaState.nextEligibleAt || null,
            reason: "authoritative quota capacity is zero",
          });
          ready.shift();
          continue;
        }
        if (cap === 0) {
          // A non-authoritative or malformed zero-capacity result cannot safely remain pending:
          // leaving it in `ready` makes the outer loop synchronously revisit the same task forever.
          // Fail closed and retain a typed quota failure so the caller can diagnose the missing
          // capacity signal instead of accidentally treating it as provider progress.
          const error = new Error("quota capacity is zero without authoritative deferral");
          error.code = "E_QUOTA_CAPACITY_ZERO";
          markFailure(task, error, "quota");
        }
        break;
      }

      ready.shift();
      let reservation = null;
      if (reserve) {
        try {
          reservation = reserve(task, quotaState);
        } catch (error) {
          markFailure(task, error, "reserve");
          break;
        }
      }
      if (quotaState.authoritative && !reservation) {
        task.status = "deferred";
        deferred.push({
          taskId: task.taskId,
          nextEligibleAt: quotaState.nextEligibleAt || null,
          reason: "quota reservation unavailable",
        });
        continue;
      }

      task.status = "running";
      let promise;
      promise = Promise.resolve()
        .then(async () => {
          try {
            const value = await runTask(task);
            task.status = "done";
            outputs.set(task.taskId, value);
          } catch (error) {
            markFailure(task, error, "run");
          } finally {
            if (reservation && release) {
              try {
                await release(reservation);
              } catch (error) {
                markFailure(task, error, "release");
              }
            }
          }
        })
        .catch(error => {
          // Bookkeeping itself must never create an unobserved rejected promise.
          markFailure(task, error, "scheduler");
        })
        .finally(() => {
          running.delete(promise);
        });
      running.add(promise);
    }

    if (running.size) await Promise.race(running);
    else if (failures.length) continue;
    else if (deferred.length) {
      propagateDeferredDependencies(rows, deferred);
      const unresolved = [...rows.values()].filter(task => task.status === "pending");
      if (unresolved.length) continue;
      wake(deferred);
      break;
    }
  }

  if (failures.length) {
    const error = new AggregateError(
      failureErrors,
      `worker DAG failed in ${failures.length} operation${failures.length === 1 ? "" : "s"}: ${failures.map(row => `${row.taskId}:${row.phase}`).join(", ")}`,
    );
    error.workerFailures = failures;
    error.tasks = [...rows.values()];
    throw error;
  }

  const reducerCalled = typeof reduce === "function" && !deferred.length;
  if (reducerCalled) await reduce([...outputs.entries()].sort(([a], [b]) => a.localeCompare(b)));
  return {
    tasks: [...rows.values()],
    outputs,
    reducerCalled,
    deferred,
    failures,
    concurrencyCeiling: resourceLimit(resourceClass, policy),
  };
}
