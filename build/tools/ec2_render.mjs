#!/usr/bin/env node
// EC2 Spot render worker orchestration (production overhaul 2026-07-10, user-directed).
// EC2 Spot render path. Failures are reported and stop; render strategy never changes silently.
// Why not Lambda: @hyperframes/aws-lambda's planner extracts the WHOLE composition's frames to
// a single invocation's /tmp before chunking starts, hard-capped by AWS at 10GiB — architectural,
// not tunable (see SUITE_LESSONS.md). An EC2 instance has no such ceiling.
// Why not Fargate: too expensive for sustained render workloads vs Spot (user directive).
//
// Flow per chapter: tar the chapter dir (HTML + its own assets/fonts/vendor) → upload to
// s3://<bucket>/render-jobs/<jobId>/in.tar.gz → launch ONE self-terminating Spot instance whose
// UserData bootstraps Node+ffmpeg+Chrome deps, runs the SAME `npx hyperframes render` command
// render_chapter.mjs uses locally, uploads render.mp4 to .../out/render.mp4, then shuts itself
// down → poll S3 for the result → download to chapters/<ch>/render.mp4 → DELETE the S3 job
// prefix immediately (mandatory: S3 stays empty between jobs, cost mitigation, user directive).
// Spot-capacity failure or timeout is a classified hard failure. A renderer change requires a
// new explicit user-run stage; this command never leaves ambiguous mixed-render provenance.
//
// Usage: node build/tools/ec2_render.mjs <chaptersDir> [--all] [--chapter <id>] [--timeout-min 25]
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {chapterFingerprint,sha256File} from "./lib/render_fingerprint.mjs";
import {resolveEpisodeMode,sliceBasename} from "./lib/episode_mode.mjs";
import {assertSafeChapterAssetReferences, stagingRelativePath} from "./lib/render_asset_references.mjs";
verifyGateIntegrity("ec2_render.mjs");

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, "..", "..");

const REGION = "eu-north-1";
const BUCKET = "hyperframes-suite-renderbucket-aam5e8cjhrik";
const IAM_PROFILE = "hyperframes-render-ec2";
const SG_ID_CACHE = path.join(__dir, "aws", ".sg-id");
// c6i.2xlarge = 8 vCPU, the account's full Spot quota in eu-north-1 (L-34B43A08, confirmed
// 2026-07-10) — a 4xlarge (16 vCPU) exceeds it and fails with MaxSpotInstanceCountExceeded.
// A quota increase request would allow bigger instances later; 8 vCPU is still a solid worker.
const INSTANCE_TYPE = "c6i.2xlarge";
const AMI_SSM_PARAM = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64";

const argv = process.argv.slice(2);
const chaptersDir = argv.find(a => !a.startsWith("--"));
const doAll = argv.includes("--all");
const chapterFlagIndex = argv.indexOf("--chapter");
const chapterFilterRaw = chapterFlagIndex === -1 ? null : argv[chapterFlagIndex + 1];
if (chapterFlagIndex !== -1 && (!chapterFilterRaw || chapterFilterRaw.startsWith("--"))) {
  console.error("usage: ec2_render.mjs <chaptersDir> [--all] [--chapter <id>] [--timeout-min N] — --chapter requires a value");
  process.exit(2);
}
const chapterFilter = chapterFilterRaw;
// Explicit-intent guard (2026-08-05, sweep fix): every EC2 render is a real Spot-instance cost.
// Neither flag present must never silently fall through to "render everything" — require the
// caller to say --all (batch) or --chapter <id> (single) on purpose.
if (!doAll && !chapterFilter) {
  console.error("usage: ec2_render.mjs <chaptersDir> [--all] [--chapter <id>] [--timeout-min N] — pass --all to render every chapter or --chapter <id> for one (Spot renders cost money; no implicit default)");
  process.exit(2);
}
// 35min default: a cold worker's long pole is `npm ci` re-downloading hyperframes' bundled
// headless Chrome (~300MB) fresh every boot (no prebaked AMI yet) — 15min undershot this on the
// first live test with zero visibility into why. See userData()'s `stage` breadcrumbs for what's
// actually slow; a future prebaked AMI would remove this cold-start cost entirely.
const timeoutMinRaw = argv.includes("--timeout-min") ? argv[argv.indexOf("--timeout-min") + 1] : null;
const timeoutMin = timeoutMinRaw == null ? 35 : parseInt(timeoutMinRaw, 10);
if (!Number.isFinite(timeoutMin) || timeoutMin <= 0) {
  console.error(`usage: --timeout-min must be a positive number, got "${timeoutMinRaw}"`);
  process.exit(2);
}
if (!chaptersDir) { console.error("usage: ec2_render.mjs <chaptersDir> [--all] [--chapter <id>] [--timeout-min N]"); process.exit(2); }

const AWS_PROFILE = (() => {
  const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  return env.match(/^AWS_PROFILE=(.+)$/m)?.[1]?.trim();
})();
const awsEnv = { ...process.env, AWS_PROFILE, AWS_REGION: REGION };

function aws(args) {
  return execFileSync("aws", args, { encoding: "utf8", env: awsEnv });
}

function verifyCloudRender(chDir,chId){
  const out=path.join(chDir,"render.mp4"),html=fs.readFileSync(path.join(chDir,"index.html"),"utf8"),expected=Number((html.match(/data-duration="([\d.]+)"/)||html.match(/data-composition-duration="([\d.]+)"/)||[])[1]),fps=Number((html.match(/data-fps="(\d+)"/)||[])[1]||25);
  if(fps!==25)throw new Error(`${chId}: EC2 worker policy is 25fps but composition declares ${fps}fps`);
  const info=JSON.parse(execFileSync("ffprobe",["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",out],{encoding:"utf8"}));const duration=Number(info.format?.duration||0),video=(info.streams||[]).find(x=>x.codec_type==="video"),audio=(info.streams||[]).find(x=>x.codec_type==="audio"),bytes=fs.statSync(out).size;
  if(!Number.isFinite(expected)||!Number.isFinite(duration)||Math.abs(duration-expected)>.5||video?.width!==1920||video?.height!==1080||!audio||bytes<Math.max(200000,expected*30000))throw new Error(`${chId}: downloaded EC2 render failed duration/1920x1080/audio/size verification`);
  const episode=(chDir.match(/[\\/](EP\d{3})[\\/]/i)||[])[1]?.toUpperCase(),inputFingerprint=chapterFingerprint(ROOT,chDir);if(!episode||!inputFingerprint)throw new Error(`${chId}: cannot fingerprint EC2 render inputs`);
  const provenance={schemaVersion:1,episode,chapter:chId,renderedAt:new Date().toISOString(),inputFingerprint,outputSha256:sha256File(out),bytes,durationSeconds:duration,quality:"standard",fps,renderer:"hyperframes-ec2-spot"},file=path.join(chDir,"render_provenance.json"),temp=`${file}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(provenance,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);
  const state=spawnSync(process.execPath,[path.join(__dir,"state.mjs"),"render",`${episode}/${chId}`,"--status","done","--auto"],{cwd:ROOT,encoding:"utf8",env:{...process.env,PIPELINE_INTERNAL_CALL:"1"}});if(state.status!==0)throw new Error(`${chId}: state rejected EC2 render completion`);return true;
}

// UserData bootstrap script — runs as root on first boot of the Spot instance.
// NO "set -e": a failing render must still reach the report/upload block below, or the "done"
// marker never gets written and the orchestrator just times out with zero information (exactly
// what happened on the first live test — the failure mode was invisible). A trap guarantees a
// FAIL marker + self-terminate even on a totally unexpected crash, so an instance never sits
// there running (and billing) with no result ever reported.
function userData(jobId, chId) {
  const stagePath = `s3://${BUCKET}/render-jobs/${jobId}/out/stage`;
  const script = `#!/bin/bash
exec > /var/log/render-worker.log 2>&1
echo "=== render worker boot $(date) ==="
stage() { echo "$1" > /tmp/stage; aws s3 cp /tmp/stage ${stagePath} --region ${REGION} 2>/dev/null; }
finish() {
  local status="$1"
  echo "$status" > /tmp/done
  # Upload the log BEFORE the done marker: the orchestrator polls for "done" and, on FAIL,
  # immediately tries to fetch worker.log — uploading done first creates a race where the log
  # fetch can beat this log upload and come back empty.
  aws s3 cp /var/log/render-worker.log s3://${BUCKET}/render-jobs/${jobId}/out/worker.log --region ${REGION} 2>/dev/null
  aws s3 cp /tmp/done s3://${BUCKET}/render-jobs/${jobId}/out/done --region ${REGION} 2>/dev/null
  INSTANCE_ID=$(curl -s http://169.254.169.254/latest/meta-data/instance-id)
  aws ec2 terminate-instances --instance-ids $INSTANCE_ID --region ${REGION} 2>/dev/null || shutdown -h now
  exit 0
}
trap 'finish FAIL' ERR
stage "installing-deps"
# Amazon Linux 2023's dnf-packaged Node (nodejs20) is too old for hyperframes' puppeteer dep
# (needs >=22.12, confirmed live 2026-07-10: EBADENGINE on @puppeteer/browsers@3.0.6) — install
# current Node via NodeSource's official setup script instead of the stale AL2023 repo package.
curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
# ffmpeg is NOT in Amazon Linux 2023's default dnf repos at all (licensing) — confirmed live
# 2026-07-10 ("Unable to find a match: ffmpeg"), not a flaky mirror. A static build sidesteps
# needing RPM Fusion/EPEL entirely and is more portable across any future AMI choice anyway.
# Full headless-Chrome runtime lib list per hyperframes' own live error output (2026-07-10):
# "Chrome cannot launch (missing system libraries)... missing libxkbcommon.so.0" + its printed
# fix command — nspr, libxkbcommon, at-spi2-core were the specific gaps vs the first guess.
dnf install -y nodejs tar gzip xz \\
  nss nspr atk at-spi2-atk at-spi2-core cups-libs libdrm libxkbcommon \\
  libXcomposite libXdamage libXfixes libXrandr mesa-libgbm alsa-lib pango cairo
curl -sL https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz -o /tmp/ffmpeg.tar.xz
mkdir -p /tmp/ffmpeg-static && tar xf /tmp/ffmpeg.tar.xz -C /tmp/ffmpeg-static --strip-components=1
cp /tmp/ffmpeg-static/ffmpeg /tmp/ffmpeg-static/ffprobe /usr/local/bin/
mkdir -p /work && cd /work
stage "downloading-job"
aws s3 cp s3://${BUCKET}/render-jobs/${jobId}/in.tar.gz in.tar.gz --region ${REGION}
tar xzf in.tar.gz
stage "npm-install"
# npm install, not npm ci — the lock file drifts on a platform-dependent optional-dep tree
# (proxy-agent's transitive deps differ Windows-authored vs this Linux worker's resolution,
# confirmed live 2026-07-10: "Missing: proxy-agent@8.0.2 from lock file" etc.) and npm ci refuses
# to proceed on any drift. This is a disposable worker — determinism-via-lockfile doesn't matter
# here the way it would for a shared dev environment.
npm install --no-audit --no-fund
stage "rendering"
FFMPEG_ENCODE_TIMEOUT_MS=1200000 npx hyperframes render chapter -o chapter/render.mp4 --format mp4 --quality standard --fps 25
if [ -f chapter/render.mp4 ]; then
  stage "uploading-result"
  aws s3 cp chapter/render.mp4 s3://${BUCKET}/render-jobs/${jobId}/out/render.mp4 --region ${REGION}
  finish OK
else
  finish FAIL
fi
`;
  return Buffer.from(script).toString("base64");
}

// Resolve every asset the chapter's index.html actually references and copy the REAL file
// (not a symlink) into a flat staging dir, mirroring its relative path. `chapters/<ch>/assets`
// and `.../fonts` are symlinks back to the 1.3GB project-root assets/ tree (confirmed
// 2026-07-10) — naively tarring the chapter dir either ships broken symlinks (Windows absolute
// paths, meaningless on the Linux worker) or, if dereferenced, the ENTIRE 1.3GB tree. Neither
// is right; ship only what this one chapter uses.
function stageChapter(chDir, stageDir) {
  // Validate the complete local resource graph before creating any staging
  // bytes. This follows external CSS/@import edges and binds every copied file
  // to a SHA-256 so a hashless or changed source cannot enter the cloud payload.
  const report = assertSafeChapterAssetReferences({ chapterDir: chDir, projectRoot: ROOT });
  fs.mkdirSync(stageDir, { recursive: true });
  fs.copyFileSync(path.join(chDir, "index.html"), path.join(stageDir, "index.html"));
  // The per-chapter slice is input-video.mp4 ONLY in talking-head mode; a vo-only episode (this
  // channel's documented default, see lib/episode_mode.mjs) slices to input-audio.mp3 instead.
  // Hardcoding the mp4 name here made every vo-only chapter die with ENOENT before it ever
  // reached S3, while slice_episode/render_chapter/audit_layout all resolved it through the
  // shared helper — exactly the "duplicated check drifts" failure that lib exists to prevent.
  const sliceFile = sliceBasename(resolveEpisodeMode(ROOT).mode);
  fs.copyFileSync(path.join(chDir, sliceFile), path.join(stageDir, sliceFile));
  const refs = new Map();
  for (const row of report.references) {
    const rel = stagingRelativePath({ row, chapterDir: chDir, projectRoot: ROOT });
    const prior = refs.get(rel);
    if (prior && prior.sha256 !== row.sha256) throw new Error("conflicting hashes for staged asset " + rel);
    refs.set(rel, row);
  }
  for (const [rel, row] of refs) {
    const real = row.resolved;
    const dest = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(real, dest);
    if (sha256File(dest) !== row.sha256) throw new Error("staged asset hash changed during copy: " + rel);
  }
  console.log(`staged ${refs.size} referenced asset(s) + index.html + ${sliceFile}`);
}

async function renderOnSpot(chDir, chId) {
  const jobId = `${chId}-${Date.now()}`;
  console.log(`\n━━━ EC2 SPOT render ${chId} (job ${jobId}) ━━━`);

  const stageDir = path.join(ROOT, `.ec2stage-${jobId}`);
  const tmpTar = path.join(ROOT, `.ec2job-${jobId}.tar.gz`);
  console.log(`staging ${path.basename(chDir)} (referenced assets only, symlinks resolved to real files)...`);
  stageChapter(chDir, stageDir);
  // --force-local: GNU tar on Windows otherwise reads "C:\..." as a "host:path" remote-tar spec
  // (the drive-letter colon looks like a hostname separator) and fails with "Cannot connect to C".
  execFileSync("tar", ["--create", "--gzip", "--force-local", `--file=${tmpTar}`, "-C", ROOT,
    "--transform", `s,^${path.basename(stageDir)},chapter,`,
    "package.json", "package-lock.json", path.basename(stageDir)], { cwd: ROOT });
  fs.rmSync(stageDir, { recursive: true, force: true });

  const sizeMb = (fs.statSync(tmpTar).size / 1e6).toFixed(1);
  // instanceId/ok declared outside try so the finally block below can always attempt cleanup,
  // even if ANY step from here on throws (e.g. MaxSpotInstanceCountExceeded on run-instances,
  // confirmed live 2026-07-10 — that failure propagated straight out of this function and
  // skipped S3 cleanup entirely, leaving a job prefix behind). The try starts BEFORE the upload
  // (not after) — content lands in S3 at the upload call, so cleanup must cover it from there,
  // not from some later line that assumes upload already succeeded cleanly.
  let instanceId = null, ok = false, cleanupErrors = [], primaryError = null;
  try {
    console.log(`uploading job package (${sizeMb} MB)...`);
    aws(["s3", "cp", tmpTar, `s3://${BUCKET}/render-jobs/${jobId}/in.tar.gz`]);
    fs.unlinkSync(tmpTar);

    const sgId = fs.existsSync(SG_ID_CACHE) ? fs.readFileSync(SG_ID_CACHE, "utf8").trim()
      : JSON.parse(aws(["ec2", "describe-security-groups", "--filters", "Name=group-name,Values=hyperframes-render-sg", "--output", "json"])).SecurityGroups[0].GroupId;
    const ami = aws(["ssm", "get-parameter", "--name", AMI_SSM_PARAM, "--query", "Parameter.Value", "--output", "text"]).trim();

    console.log(`launching Spot ${INSTANCE_TYPE} (ami ${ami})...`);
    // TRANSIENT-QUOTA RETRY (2026-07-13, SUITE_LESSONS.md 2026-07-11): back-to-back sequential
    // chapter launches can hit MaxSpotInstanceCountExceeded transiently — the PREVIOUS instance's
    // terminate-instances call may not have fully released its vCPU quota reservation before this
    // run-instances call. A bounded retry absorbs only the known quota-release race; every other
    // hit was wasting the cloud attempt. Retry twice with bounded backoff, then hard-fail with
    // the producing error so run_episode can classify it; never change renderer silently.
    const runInstancesArgs = ["ec2", "run-instances",
      "--image-id", ami,
      "--instance-type", INSTANCE_TYPE,
      "--iam-instance-profile", `Name=${IAM_PROFILE}`,
      "--security-group-ids", sgId,
      "--instance-market-options", JSON.stringify({ MarketType: "spot", SpotOptions: { SpotInstanceType: "one-time", InstanceInterruptionBehavior: "terminate" } }),
      "--user-data", userData(jobId, chId),
      "--tag-specifications", `ResourceType=instance,Tags=[{Key=Role,Value=hyperframes-render-worker},{Key=JobId,Value=${jobId}}]`,
      "--instance-initiated-shutdown-behavior", "terminate",
      "--output", "json"];
    let runResult;
    for (let attempt = 1; ; attempt++) {
      try {
        runResult = JSON.parse(aws(runInstancesArgs));
        break;
      } catch (e) {
        const msg = e.stderr?.toString?.() || e.message || "";
        if (attempt < 3 && /MaxSpotInstanceCountExceeded/i.test(msg)) {
          const waitMs = attempt * 5000;
          console.log(`MaxSpotInstanceCountExceeded (transient, likely prior instance's quota not yet released) — retry ${attempt}/2 in ${waitMs / 1000}s`);
          // Windows: `cmd /c timeout /t N` fails with "Input redirection is not supported" when
          // stdin isn't a console (as it isn't with stdio:'ignore' here) — use PowerShell's
          // Start-Sleep instead, which has no such stdin requirement.
          execFileSync(process.platform === "win32" ? "powershell" : "sleep",
            process.platform === "win32" ? ["-NoProfile", "-Command", `Start-Sleep -Seconds ${waitMs / 1000}`] : [String(waitMs / 1000)],
            { stdio: "ignore" });
          continue;
        }
        throw e;
      }
    }
    instanceId = runResult.Instances[0].InstanceId;
    console.log(`instance ${instanceId} launched, polling s3://${BUCKET}/render-jobs/${jobId}/out/done ...`);

    const deadline = Date.now() + timeoutMin * 60_000;
    let done = null, lastStage = "";
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 20_000));
      try {
        done = aws(["s3", "cp", `s3://${BUCKET}/render-jobs/${jobId}/out/done`, "-"]).trim();
        break;
      } catch {
        let stage = "";
        try { stage = aws(["s3", "cp", `s3://${BUCKET}/render-jobs/${jobId}/out/stage`, "-"]).trim(); } catch {}
        if (stage && stage !== lastStage) { console.log(`  stage: ${stage}`); lastStage = stage; }
        console.log(`  ...waiting (${Math.round((deadline - Date.now()) / 1000)}s left)`);
      }
    }
    ok = await finishJob(done, jobId, chDir, chId);
  } catch (error) { primaryError=error; } finally {
    // MANDATORY cleanup — S3 stays empty between jobs (cost mitigation, user directive) — runs
    // on every exit path (success, FAIL, timeout, or an exception anywhere above).
    try { aws(["s3", "rm", `s3://${BUCKET}/render-jobs/${jobId}/`, "--recursive"]); } catch (error) { cleanupErrors.push(`S3 cleanup: ${error.message}`); }
    if (instanceId) try { aws(["ec2", "terminate-instances", "--instance-ids", instanceId]); } catch (error) { cleanupErrors.push(`instance termination: ${error.message}`); }
    try { fs.rmSync(stageDir,{recursive:true,force:true});fs.rmSync(tmpTar,{force:true}); } catch (error) { cleanupErrors.push(`local staging cleanup: ${error.message}`); }
  }
  if (primaryError) throw new Error(`${primaryError.message}${cleanupErrors.length?`; cleanup also failed: ${cleanupErrors.join("; ")}`:""}`);
  if (cleanupErrors.length) throw new Error(`cloud cleanup failed: ${cleanupErrors.join("; ")}`);
  return ok;
}

// Runs INSIDE the try block above, BEFORE the finally's S3 cleanup wipes the job's out/ dir —
// pulling render.mp4 / worker.log down must happen first. Returns true only on a verified,
// downloaded render.mp4. Every other case remains a hard failure for the caller to classify.
async function finishJob(done, jobId, chDir, chId) {
  if (done === "OK") {
    console.log("render complete — downloading result...");
    aws(["s3", "cp", `s3://${BUCKET}/render-jobs/${jobId}/out/render.mp4`, path.join(chDir, "render.mp4")]);
    return fs.existsSync(path.join(chDir, "render.mp4"))&&verifyCloudRender(chDir,chId);
  }
  console.error(`EC2 SPOT RENDER ${done === "FAIL" ? "reported FAIL" : "TIMED OUT"} for ${chId} — renderer switch is forbidden; fixing the producer is required`);
  // Pull the worker's log before the mandatory S3 wipe (in the caller's finally) deletes it —
  // otherwise a FAIL is a black box (this is what happened on the first live test: no way to
  // tell dnf/npm/render was the slow/failing step).
  try {
    const logDest = path.join(ROOT, `ec2-worker-${jobId}.log`);
    aws(["s3", "cp", `s3://${BUCKET}/render-jobs/${jobId}/out/worker.log`, logDest]);
    console.error(`worker log saved to ${logDest} — inspect it before retrying`);
  } catch { console.error("no worker.log available (instance likely never got past dnf install / never reported)"); }
  return false;
}

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))
  .filter(d => !chapterFilter || d === chapterFilter)
  .map(d => path.join(chaptersDir, d));
if (!chapters.length) { console.error("no chapters found"); process.exit(2); }

let allOk = true;
for (const chDir of chapters) {
  const chId = path.basename(chDir);
  try {
    allOk = (await renderOnSpot(chDir, chId)) && allOk;
  } catch (e) {
    console.error(`EC2 SPOT setup failed for ${chId}: ${e.message} — no automatic renderer switch`);
    allOk = false;
  }
}
process.exit(allOk ? 0 : 1);
