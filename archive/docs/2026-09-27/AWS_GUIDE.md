# AWS GUIDE — remote render options (EC2 Spot, Lambda) + account switching
One AWS setup serves ALL projects. Referenced from PRODUCTION_MASTER §2.9. Synced by `npm run sync`.

**Local render is the primary path. EC2 Spot and Lambda are alternates.** Verified against the
orchestrator: `run_episode.mjs:41` declares the RENDER step as `render_chapter.mjs --all` and
`:303` invokes it — a local `hyperframes render ... --gpu`. Neither `ec2_render.mjs`
(`npm run render:spot`) nor `lambda_render.mjs` (`npm run lambda:render`) is on the default
episode path; both are opt-in commands.

Corrected 2026-08-07 (`build/audit/DOCTRINE_CONFLICTS.md` §F). This header previously read
"EC2 Spot is now the primary render path (flipped 2026-07-10, user directive)", which
contradicted `SESSION_START_PROMPT.md`'s note that Spot had since been demoted. The orchestrator
settles it: SESSION_START_PROMPT was right. The EC2 Spot *architecture* work (self-terminating
Spot workers) remains a live plan — it is simply not the current default.

Lambda §2/§3 content is kept for historical/graphics-only-composition reference only; it is NOT
viable for talking-head chapters (architectural ENOSPC ceiling, see §3).

## 1. One-time setup (SSO — no static keys, temporary auto-rotating credentials)
Prereqs on this machine (installed 2026-07-08 via winget): AWS CLI, AWS SAM CLI, bun.
```powershell
aws configure sso        # profile name: lambda  (needs your IAM Identity Center Start URL + region)
aws sso login --profile lambda
aws configure list-profiles   # verify "lambda" exists
```
Suite config: every project's `.env` carries `AWS_PROFILE=lambda` + `AWS_REGION=eu-north-1`.

## 2b. EC2 Spot rendering (PRIMARY render path — flipped 2026-07-10)
Replaces Lambda (architecturally non-viable for talking-head chapters, §3) and local-only
(slow, no parallelism) as the default. Local render remains the automatic fallback — the
orchestrator falls back on ANY Spot failure (capacity, timeout, boot error), never leaves a
chapter unrendered.

### One-time infra (already provisioned for TQP hyper 2026-07-10 — reused by siblings, same
### AWS account/bucket, no per-project setup needed)
- **S3 bucket**: `hyperframes-suite-renderbucket-aam5e8cjhrik` (`eu-north-1`) — same bucket the
  Lambda stack created; EC2 jobs use the `render-jobs/` prefix within it.
- **IAM role**: `hyperframes-render-ec2` — trust policy `build/tools/aws/ec2-trust-policy.json`
  (ec2.amazonaws.com), inline policy `build/tools/aws/ec2-s3-policy.json` (S3 get/put/delete
  scoped to `render-jobs/*` only, plus a tag-scoped `ec2:TerminateInstances` for self-shutdown).
- **Instance profile**: `hyperframes-render-ec2` (wraps the role above).
- **Security group**: `hyperframes-render-sg` (default VPC, no inbound rules, default egress-all).
- **Instance type**: `c6i.2xlarge` (8 vCPU) — the account's FULL Spot vCPU quota in `eu-north-1`
  (`L-34B43A08`, confirmed 8, not 0) as of 2026-07-10. A 32-vCPU quota increase request was
  submitted the same day and is pending AWS support review — once approved, a bigger instance
  type (e.g. `c6i.4xlarge`, 16 vCPU) can be used for faster per-chapter renders; update
  `INSTANCE_TYPE` in `build/tools/ec2_render.mjs` when that lands.

### Usage
```powershell
node build/tools/ec2_render.mjs videos/EpXXX/chapters --all
# or a single chapter:
node build/tools/ec2_render.mjs videos/EpXXX/chapters --chapter ch3_items_13_12
# npm script alias:
npm run render:spot -- videos/EpXXX/chapters --all
```
Each chapter: stages its ACTUALLY-REFERENCED assets (parses `index.html`, resolves through the
`chapters/<ch>/assets`+`fonts` symlinks to real files — those symlinks point at the whole
project-root `assets/` tree, ~1.3GB; never tar them directly) → uploads to
`s3://<bucket>/render-jobs/<jobId>/in.tar.gz` → launches ONE self-terminating Spot instance →
polls `out/stage` for progress (`installing-deps` → `downloading-job` → `npm-install` →
`rendering` → `uploading-result`) and `out/done` for the result → downloads `render.mp4` →
**deletes the entire S3 job prefix + terminates the instance in a `finally` block covering every
exit path** (mandatory: S3 stays empty between jobs, cost mitigation, user directive — verify
with `aws s3 ls s3://hyperframes-suite-renderbucket-aam5e8cjhrik/render-jobs/ --recursive` if
you ever suspect a leak; should always be empty between runs).

### Bootstrap fixes baked into `ec2_render.mjs`'s UserData script (all confirmed live, 6 test
### iterations, 2026-07-10 — do not re-discover these if you ever touch the script)
1. Windows `tar` reads `C:\...` as a `host:path` remote-tar spec — pass `--force-local` as its
   own long-form flag (combined into `czf` breaks tar's parser).
2. Amazon Linux 2023's `dnf` repos ship **no ffmpeg at all** (licensing) — a static build from
   johnvansickle.com is downloaded instead (user-confirmed source).
3. AL2023's `dnf`-packaged Node (`nodejs20`) is too old for hyperframes' puppeteer dependency
   (needs ≥22.12) — installed via NodeSource's `setup_22.x` script instead (user-confirmed
   source).
4. `npm ci` refuses on any lockfile drift (a Windows-authored `package-lock.json` resolves a
   different `proxy-agent` transitive-dep tree than the Linux worker) — the worker uses
   `npm install` instead (it's disposable; determinism-via-lockfile doesn't matter there).
5. Headless Chrome needs `libxkbcommon`, `nspr`, `at-spi2-core` (among the more obvious libs) —
   these were the actual gaps AL2023 didn't have by default; read hyperframes' own "missing
   .so" error output rather than guessing a generic dependency list if this ever breaks again.
6. The UserData script does NOT use `set -e` — a render failure must still reach the code that
   writes a FAIL marker to S3, or the orchestrator just times out with zero information (this
   is exactly what happened on an early test). Uses a `trap 'finish FAIL' ERR` + `stage()`/
   `finish()` breadcrumb pattern instead so every exit path reports back.
7. The orchestrator's own cleanup (S3 delete + instance terminate) is wrapped in a `try/finally`
   covering the ENTIRE job body starting from the upload — a launch-time failure (hit live:
   `MaxSpotInstanceCountExceeded` when the instance type didn't fit quota) otherwise skips
   cleanup and leaves an orphaned S3 object forever.

Full lesson-by-lesson detail: `SUITE_LESSONS.md` (search "EC2 Spot render worker").

## 2. Deploy the render stack (ONCE, from TQP hyper — siblings reuse it via sync)
```powershell
npx hyperframes lambda deploy --stack-name hyperframes-suite --profile lambda --region eu-north-1 --memory 2048 --concurrency -1
```
⚠ `--concurrency -1` (no reservation) is REQUIRED on new/free-tier accounts: their Lambda
account limit is 10, and reserving any amount would drop unreserved below AWS's minimum of 10
(stack rollback: "UnreservedConcurrentExecution below its minimum value"). The account cap of
10 already limits parallel chunks; renders use `--max-parallel-chunks 8`. If AWS later raises
the account limit (request via Service Quotas), a redeploy with `--concurrency 8` is optional.
```powershell
```
Writes `.hyperframes/lambda-stack-hyperframes-suite.json` (synced to siblings — no per-project deploy).
Re-running is idempotent. `npx hyperframes lambda destroy` removes the stack (S3 bucket is retained — empty/delete manually).

### Why 2048MB / concurrency 8 (FREE-TIER-FIRST cost tuning — do not raise without a reason)
- Default deploy memory is **10240MB — 5× the cost for zero benefit at 1080p**. 2GB is the
  known-good floor for headless Chrome + ffmpeg at 1920×1080 (Remotion's 1080p default);
  Lambda CPU scales with memory, cost = GB-seconds.
- **AWS always-free tier: 400,000 GB-s + 1M requests EVERY month.** At 2GB that is ~200,000s
  of chunk compute free. One 150s chapter ≈ 16 chunks × ~90s × 2GB ≈ 2,880 GB-s → a full
  8-chapter episode ≈ 23k GB-s — **~17 episodes/month land at $0**. Past free tier:
  ~$0.05/chapter (~$0.40/episode). S3/Step Functions add pennies; empty the render bucket
  periodically (storage is the only thing that accrues while idle).
- Concurrency 8 caps parallel invocations (costs nothing; avoids account-quota throttle; chunks queue).
- If chunks OOM or crawl at 2048: redeploy with `--memory 3008` and log it via
  `node build/tools/state.mjs log "lambda memory 2048→3008: <why>" --level fix --suite`.
- **Budget guard (free $100 credit):** check `npx hyperframes lambda progress <renderId>`
  cost after EVERY lambda render and record it in PIPELINE_STATE; set an AWS Budgets alert
  at $5/month in the console (Billing → Budgets) so drift emails you before it matters.

## 3. Lambda rendering (legacy — EC2 Spot in §2b is primary; local remains the automatic fallback)

### ⚠ Lambda architectural limitation (confirmed 2026-07-09 after full debug)
The hyperframes Lambda plan step extracts ALL video frames as PNGs to Lambda /tmp before
chunked rendering begins. A 3-minute 1080p talking-head chapter = ~4–5 GB of PNG frames per
plan attempt. Step Functions retries on failure → two retries exhaust Lambda's 10 GB /tmp
(ENOSPC). Additional blockers encountered: Sparticuz Chromium has no H.264 decode (fixed by
WebM conversion), planDir ceiling was 2 GB hard-coded (patched to 8 GB), but /tmp exhaustion
on retry is unfixable without changing the hyperframes Lambda architecture itself.

**Use EC2 Spot (§2b) as the primary path for talking-head chapters now. `npm run render:ch`
(local) remains the automatic fallback ec2_render.mjs calls on any Spot failure — it has no
disk ceiling and is still the correct tool for compositions with embedded video, just no
longer the first choice.**

Lambda IS viable for short (<30s) graphics-only compositions with no embedded video — motion
graphics, title cards, outros, statics. For those:
```powershell
npm run lambda:render -- videos/EpXXX/chapters/<ch>
npx hyperframes lambda progress <renderId>    # accrued cost — record in PIPELINE_STATE
```
- ⚠ Windows-junction caveat: chapter dirs use junctions (assets/fonts/vendor → project root).
  If a lambda render shows missing assets/fonts, upload a junction-dereferenced copy:
  `robocopy <chapterDir> <tmpDir> /E /SL:0` equivalent (`robocopy ... /E` dereferences junction content by default), then `lambda render <tmpDir>`.
- Verify output like any render: ffprobe duration vs manifest ±0.5s, spot-frames for fonts.

## 4. Account/profile switcher (quota issues, new accounts)
```powershell
aws configure list-profiles          # what exists
aws configure sso                    # add a NEW account/profile — give it a UNIQUE name at the "CLI profile name" prompt
aws sso login --profile <name>       # refresh an expired session
```
Then point the suite at it: change `AWS_PROFILE=<name>` in TQP's `.env` → `npm run sync`.
Redeploy the stack under the new account: `npx hyperframes lambda deploy ... --profile <name>`.

## 5. OPTIONAL: Claude Code on AWS Bedrock (quota-emergency switch — OFF by default)
⚠ **Warning:** the snippet below reroutes Claude Code ITSELF to AWS Bedrock **billing for every
session, permanently**, until removed. It has nothing to do with video rendering. Use it only if
you hit an Anthropic-side quota wall and accept AWS pay-per-token billing. Also verify Claude
model availability for Bedrock in your region first (eu-north-1 may require a cross-region
inference profile).
To enable, add to `%USERPROFILE%\.claude\settings.json`:
```json
{
  "env": { "CLAUDE_CODE_USE_BEDROCK": "1", "AWS_PROFILE": "lambda", "AWS_REGION": "eu-north-1" },
  "awsAuthRefresh": "aws sso login --profile lambda"
}
```
To disable: remove those keys. Claude Code returns to normal Anthropic billing.
