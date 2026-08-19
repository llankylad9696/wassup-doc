import os from "node:os";

const PROVIDER_BOUND_RESOURCES = new Set([
  "network-retrieval",
  "cheap-llm-text",
  "image-triage",
  "image-generation",
  "premium-model",
]);

/**
 * Local CPU count is a useful safety ceiling for work that actually burns local CPU. It is not a
 * valid concurrency limit for provider-bound work: a 2-vCPU GitHub runner (and many lightweight
 * production hosts) can safely keep several remote LLM/HTTP requests in flight. The old universal
 * `cpus/2` cap silently serialized cheap-LLM DAGs to one request on those machines.
 */
export function machineConcurrencyLimit(resourceClass = "cpu-light") {
  if (PROVIDER_BOUND_RESOURCES.has(resourceClass)) return Infinity;
  const cpus = Math.max(1, os.availableParallelism?.() || os.cpus()?.length || 1);
  if (resourceClass === "heavy-ffmpeg-render") return Math.max(1, Math.floor(cpus / 2));
  return cpus;
}

export function resourceLimit(resourceClass, policy, requested) {
  const configured = Number(policy?.routing?.maxParallelByResource?.[resourceClass] || 1);
  const requestedLimit = Number(requested);
  const requestedCeiling = Number.isFinite(requestedLimit) && requestedLimit > 0 ? requestedLimit : Infinity;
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
  const finiteOrInfinity = value => value == null ? Infinity : Number(value);
  const tokens = Number(estimatedTokensPerTask) > 0
    ? Math.floor(finiteOrInfinity(remainingTokens) / Number(estimatedTokensPerTask))
    : Infinity;
  return Math.max(0, Math.min(
    resourceLimit(resourceClass, policy, requested),
    finiteOrInfinity(readyTasks),
    finiteOrInfinity(providerConcurrency),
    finiteOrInfinity(remainingRequests),
    tokens,
  ));
}

function validateDag(tasks) {
  if (!Array.isArray(tasks)) throw new Error("worker DAG tasks must be an array");
  const ids = new Set();
  for (const task of tasks) {
    const id = String(task?.taskId || "");
    if (!id) throw new Error("worker DAG task is missing taskId");
    if (ids.has(id)) throw new Error(`worker DAG contains duplicate taskId ${id}`);
    ids.add(id);
  }
  for (const task of tasks) {
    for (const dependency of task.dependencies || []) {
      if (dependency === task.taskId) throw new Error(`worker DAG task ${task.taskId} depends on itself`);
      if (!ids.has(dependency)) throw new Error(`worker DAG task ${task.taskId} depends on missing task ${dependency}`);
    }
  }
}

function failureRecord(task, error) {
  return {
    taskId: task.taskId,
    name: error instanceof Error ? error.name : "Error",
    message: error instanceof Error ? error.message : String(error),
    code: error && typeof error === "object" && "code" in error ? error.code ?? null : null,
  };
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

  while ([...rows.values()].some(task => !["done", "deferred", "failed"].includes(task.status))) {
    // Once any worker fails we stop launching new work, but we do not return while already-started
    // workers are still running. Returning early used to orphan provider work behind the caller,
    // which could consume quota, mutate caches, or release reservations after the stage had already
    // reported failure. Drain the bounded in-flight set first, then fail the DAG as one unit.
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

    if (!ready.length && !running.size)
      throw new Error("worker DAG is blocked by a dependency cycle or failed parent");

    while (ready.length && !failures.length) {
      const task = ready[0];
      const quotaState = typeof quota === "function" ? quota(task) : {};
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
        break;
      }

      ready.shift();
      const reservation = reserve ? reserve(task, quotaState) : null;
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
        .then(() => runTask(task))
        .then(value => {
          task.status = "done";
          outputs.set(task.taskId, value);
        })
        .catch(error => {
          task.status = "failed";
          failures.push(failureRecord(task, error));
          failureErrors.push(error instanceof Error ? error : new Error(String(error)));
        })
        .finally(() => {
          running.delete(promise);
          if (reservation && release) release(reservation);
        });
      running.add(promise);
    }

    if (running.size) await Promise.race(running);
    else if (deferred.length) {
      wake(deferred);
      break;
    }
  }

  if (failures.length) {
    const error = new AggregateError(
      failureErrors,
      `worker DAG failed in ${failures.length} task${failures.length === 1 ? "" : "s"}: ${failures.map(row => row.taskId).join(", ")}`,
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
