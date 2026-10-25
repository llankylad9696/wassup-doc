# W743 review: five public Claude tooling repos

Method: WebFetch of each GitHub repo page only (one fetch per repo, no linked docs, no repo files read, nothing installed). All facts below are as shown on those pages. Page self-reports are marked as such. Last-commit and release dates were not visible for most repos, so maintenance status is unverified.

Project baseline for relevance: file-based MEMORY.md index, numbered handoff file, rule registry enforced by tests, Haiku subagents with strict briefs, hooks.

---

## 1. thedotmack/claude-mem

**What it is:** Persistent memory for coding agents. Captures tool-use observations during sessions, compresses them with an AI model, and injects relevant context into later sessions. Claims support for Claude Code plus many other agents.

**Skills / agents / hooks / commands / MCP:**
- Skills: `mem-search`, a Claude Desktop search skill, a troubleshoot skill. No subagents named.
- Hooks: SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop, SessionEnd; a Setup hook on `--init` / `--maintenance`. Each runs `claude-mem hook claude-code <event>`.
- Commands: `npx claude-mem install` (`--ide`, `--provider`), `repair`, `doctor`, `npm run bug-report`, plugin marketplace add/install.
- MCP: search server with tools `search`, `timeline`, `get_observations` (page says "4 MCP tools", lists 3).

**How it works:** Hooks capture session activity. A local worker (managed by Bun) serves an HTTP API and a web viewer. Storage is SQLite (sessions, observations, summaries) plus a Chroma vector DB for hybrid search; settings in `~/.claude-mem/settings.json`. Observations are compressed by an AI model, so their content goes to whichever provider is configured. Defaults and options per page: a hosted "claude-mem observer" (email magic-link sign-in, 30-day free trial, then falls back to the user's Anthropic plan unless subscribed); or the user's own OpenRouter or Gemini key; or the Anthropic plan; local-only observation needs `--provider host`. Optional Cloud Sync to cmem.ai and an optional TeamBrain shared workspace. Sign-in can be skipped with an explicit provider flag, `CLAUDE_MEM_ONLINE_OPTIN=false`, or non-interactive install. The page does not state exactly what content goes to each provider and does not describe telemetry; the repo reportedly has a file named `posthog-self-driving-report.md` whose purpose the page does not explain. Page also includes a section promoting a third-party token ("CMEM") with a contract address.

**Install footprint:** `npx claude-mem install` or plugin marketplace. Needs Node 20+; auto-installs Bun and uv. Bun-managed background worker HTTP service runs continuously; hook commands run on every lifecycle event. Windows: launcher at `%LOCALAPPDATA%\claude-mem\bin\claude-mem.exe`, added to user PATH.

**Maturity (page):** ~102.9k stars, 9.1k forks, 47 open issues, 69 open PRs, 3,650 commits, Apache-2.0, version badge 15.0.2. Release section empty in capture; last-commit date not visible.

**Relevance vs our setup:** Overlaps MEMORY.md and the handoff file, but adds automatic capture and semantic search. Main concern for us: observation content leaves the machine by default unless `--provider host`, the default path is a hosted service, and telemetry and provider data scope are unstated. Conflicts with the project's data-handling discipline unless pinned to local-only mode and reviewed.

---

## 2. alirezarezvani/claude-skills

**What it is:** MIT-licensed collection of modular skills (each a folder with SKILL.md, optional Python CLI scripts, reference templates) across about 20 domains (engineering, marketing, product, compliance, finance, research). Claims support for 13 tools.

**Skills / agents / hooks / commands / MCP:**
- Skills named: senior-architect, skill-security-auditor, playwright-pro, self-improving-agent, content-creator, rag-architect, incident-commander, mdr-745-specialist, month-end-close, agent-memory, skill-doctor, skillopt-sleep, human-gate, agent-regression-evals (page says 380 / 398 / 345 skills in different places).
- Agents/personas: 13 `cs-*` persona agents (c-level-agents); startup-cto, growth-marketer, solo-founder personas; Agent Launcher set (orchestrator, interview, stage-launch, grade-iterate, run-without-you, wrap-up).
- Commands: 21 `/c-level-agents:*` slash commands; plugin marketplace add/install.
- Hooks: a security-guidance PreToolUse hook is named; agent-memory built on Claude Code hooks; full hook set not enumerated.
- MCP: repo has `.mcp.json`; project-management bundle includes an Atlassian Remote MCP. Server contents not listed.

**How it works:** Python tools are stdlib-only and run locally. Skills are instruction files. Install copies into `~/.claude/skills/` (or Codex, Hermes, Vibe, Antigravity dirs; other tools write into project dirs). agent-memory, skill-doctor, and skillopt-sleep read real Claude Code session history; skillopt-sleep is described as a nightly self-modifying process; run-without-you is a cron-driven loop. Page does not say where session-derived data is stored or whether it leaves the machine. loop-library reads a live catalog from signals.forwardfuture.ai at runtime. Agent Launcher deploys Claude Managed Agents into the user's account (BYOK). No telemetry described.

**Install footprint:** Claude Code marketplace bundles; Codex via `npx agent-skills-cli add`; Gemini and Codex install shell scripts; OpenClaw uses `bash <(curl ...)` (remote script executed directly). Windows needs symlink support (core.symlinks, Developer Mode) and PYTHONUTF8=1. About 1,611 commits, ~823 reference docs, several hundred Python scripts; total size not stated. Background: nightly self-modifying process and cron loop if those skills are enabled.

**Maturity (page):** ~28.7k stars, 4.0k forks, 238 watchers, MIT, 1,611 commits, 1 open issue. Versions cited: research-ops v2.9.0, skill-security-auditor v2.0.0. Last-commit date and release not visible. Quality claims ("production-ready") are self-reported. README cites 5,200+ stars, page shows 28.7k (count inconsistency).

**Relevance vs our setup:** Large skill catalog; little overlap with our rule-registry governance. Concerns: self-modifying nightly job and cron loop would change agent behavior outside our test-enforced rules; session-history readers need data-flow review before enabling; runtime catalog fetch from a third-party domain; OpenClaw curl-pipe install.

---

## 3. OthmanAdi/planning-with-files

**What it is:** File-based planning skill. Keeps `task_plan.md`, `findings.md`, `progress.md` on disk so plans survive `/clear`, compaction, and crashes. MIT. Claims 60+ agents via the Agent Skills standard; native plugins for Claude Code, Codex CLI, Qoder, Pi, Hermes, OpenCode, DeepSeek Harness.

**Skills / agents / hooks / commands / MCP:**
- Skills: `planning-with-files` plus translated variants (`-ar`, `-de`, `-es`, `-zh`, `-zht`).
- Agents: none installed as separate agents; multi-agent use via shared Markdown and per-agent JSONL ledgers.
- Hooks (Claude Code): SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, Stop (6). Other hosts 3 to 8 handlers.
- Commands (Claude Code): `/plan` (and `/planning-with-files:plan`), `/pwf`, `/status`, `/plan-doctor`, `/plan-attest`, `/plan-goal`, `/plan-loop`, `/plan-de`, `/plan-ar`, `/plan-es`, `/plan-zh`, `/plan-zht`, `/planning`.
- Scripts: `init-session`, `set-active-plan`, `resolve-plan-dir`, `attest-plan`, `check-complete`, `session-catchup.py`, `plan-doctor.sh`, `ledger-append.sh`, `ledger-summary.sh`.
- MCP: none mentioned.

**How it works:** Plans are Markdown in project root or `.planning/<id>/` (gitignored by default). Hooks re-inject selected plan context each turn and remind after writes. Gated mode can hold the agent's Stop while a phase is in_progress (with a block cap). Optional SHA-256 attestation refuses injection of a tampered plan. Automatic recovery reads only project planning files. Explicit `session-catchup.py` reads same-project local session records (`--metadata` = counts, `--replay` = bounded excerpts); page says no network or upload path, but notes that if catchup output enters model context the host may send it to its model provider. No telemetry mentioned. External services: install registries only. A demo site is linked on the page (not verified).

**Install footprint:** `/plugin marketplace add` plus `/plugin install` in Claude Code; `npx skills add`; npm (copies files, no hooks registered); other hosts via their own installers. Page: always-on context ~1,042 tokens per session on the plugin route (was ~2,254 before v3.11.0). Hooks fire per prompt and per tool call (~289 ms each, self-reported). `/plan-loop` runs a periodic tick (default 10 min). Page warns skill-route installs can lack hooks; `/plan-doctor` verifies.

**Maturity (page):** ~27.6k stars, 2.3k forks, 113 watchers, MIT, 565 commits on master, 8 open issues, 2 open PRs, latest release v3.25.2 (date not shown). Benchmarks self-reported (96.7% assertion pass rate; "3 of 3" blind A/B). Trendshift badge dated 2026-01-06.

**Relevance vs our setup:** Closest overlap of the five with our numbered handoff file and plan documents. Adds per-turn hook injection and a Stop gate, which would need reconciling with our existing hooks and the "never end a turn with unrecorded job" rule. Local-only data handling is the strongest of the five on the page. Plan files would sit beside, not replace, MANDATE/DECISIONS/HANDOFF.

---

## 4. Jeffallan/claude-skills

**What it is:** MIT-licensed repo of 67 "specialized skills" for full-stack development (languages, frameworks, infra, APIs, testing, DevOps, security, data/ML) across 12 categories.

**Skills / agents / hooks / commands / MCP:**
- Skills named: Feature Forge, Architecture Designer, Fullstack Guardian, Test Master, DevOps Engineer, Debugging Wizard, Framework Expert, Code Reviewer, Secure Code Guardian, Security Reviewer, NestJS Expert, React Expert (67 total; full list not on page).
- Commands: `/common-ground` plus nine project-workflow commands (epic discovery through retrospective).
- Plugin: `fullstack-dev-skills`.
- MCP: Atlassian MCP server required for workflow commands (Jira/Confluence).
- Hooks and standalone agents: not mentioned.

**How it works:** Skills activate on request and load reference files (371 total). Multi-skill workflows chain skills for feature dev, bug investigation, security hardening. Jira/Confluence are reached only through the Atlassian MCP when workflow commands are used. Telemetry, data collection, and background processes: not described. Local files written and what is sent to Claude: not stated. Badges use shields.io, Trendshift, star-history.com (image requests only).

**Install footprint:** `/plugin marketplace add jeffallan/claude-skills`, then `/plugin install fullstack-dev-skills@fullstack-dev-skills`. Repo: 67 skills, 371 references, 9 workflow commands. Install size not stated.

**Maturity (page):** ~12.0k stars, ~1.2k forks, 90 watchers, MIT, 230 commits on main, 33 open issues, 7 open PRs, version badge 0.4.20 (version.json present), CI badge present. Last commit and releases not visible (Releases section empty in capture).

**Relevance vs our setup:** Domain skills for general software work; little overlap with our memory, handoff, or rule registry. Adds nothing to governance. Only real integration is Atlassian MCP, which we would not need. Unverified: hook/agent definitions and data flows (would need the repo's `.claude-plugin/` and `skills/` files).

---

## 5. elementalsouls/Claude-BugHunter

**What it is:** Claude Code skill bundle for bug bounty and external red-team work (web app hunting, enterprise identity and infrastructure chains, recon, reporting). Author listed as Sachin Sharma; ApiSmart and ThreatWatch360 shown as sponsors (page does not say they are integrated). MIT for code, CC BY 4.0 for docs.

**Skills / agents / hooks / commands / MCP:**
- Skills: 82 or 83 (page inconsistent). Named: `bb-methodology`, `redteam-mindset`, `bug-bounty`, `bb-local-toolkit`; 58 `hunt-*` skills (e.g. `hunt-oauth`, `hunt-sharepoint`, `hunt-aspnet`, `hunt-ntlm-info`); enterprise (`m365-entra-attack`, `okta-attack`, `vmware-vcenter-attack`, `enterprise-vpn-attack`, `apk-redteam-pipeline`, `cloud-iam-deep`, `mid-engagement-ir-detection`); reporting (`triage-validation`, `evidence-hygiene`, `report-writing`, `bugcrowd-reporting`, `redteam-report-template`); recon (`web2-recon`, `offensive-osint`, `osint-methodology`, `recon-scope-triage`).
- Commands: 15 total; named `/hunt`, `/recon`, `/report`.
- Agents: not described (a "subagent pattern" is mentioned only as inspiration).
- Hooks: not described; a `.githooks` folder exists, purpose not explained.
- MCP: Burp Suite MCP (`--burp-mcp` flag). HackerOne MCP is roadmap only.
- Other: deterministic engagement engine (`engine/`), `cbh` CLI (install via pipx), install scripts (`install.sh`, `install.ps1`) with manifest and `--uninstall`.

**How it works:** Skills load on plain-English topic match. `/hunt` and `cbh` manage engagement folders, state, and orchestration; the engine maps attack surface and routes findings to skills. The example workflow runs external recon tools (ProjectDiscovery subfinder, httpx; page also lists nuclei, katana, dnsx) and crt.sh queries. Storage is local (skills copied to harness dirs; engagement data in user-created folders). Page does not describe telemetry or data sent to the author. Repo has a daily star-history workflow and a weekly CVE-refresh workflow template (run in GitHub, not on the user's machine). Page notes Anthropic's runtime cyber safeguards may block some requests and recommends the Cyber Verification Program for authorized work.

**Install footprint:** Plugin route (`/plugin marketplace add`, `/plugin install`), or copy route (`scripts/install.sh` or `install.ps1`) into `~/.claude/` or `%USERPROFILE%\.claude\`; `--all` copies into OpenCode, Codex CLI, Hermes, AntiGravity dirs; `--burp-mcp` wires Burp MCP. Disk footprint not stated. No background process on the user's machine described.

**Maturity (page):** ~5.3k stars, 812 forks, 35 watchers, 254 commits, 2 open issues, MIT (code) / CC BY 4.0 (content). No release version or last-commit date visible. Credits doc cites 43 original plus 8 vendored skills, which does not match the 58 `hunt-*` count.

**Relevance vs our setup:** Out of scope for the video pipeline. Offensive-security content and external recon tooling that touches third-party targets; would need authorization scoping before any use. No overlap with our memory, handoff, or rule governance.

---

## Gaps (could not read or verify)
- No repo files, `.claude-plugin/` manifests, hook scripts, or linked docs were read; all hook/agent/data-flow facts are from the GitHub page summaries only.
- Last-commit and latest-release dates missing for all five (maintenance status unverified).
- Claude-mem: exact content sent per provider, and the purpose of `posthog-self-driving-report.md`, unresolved.
- alirezarezvani: where session-history data is stored and whether it leaves the machine, unresolved.
- planning-with-files: demo site linked on page not checked; benchmark claims self-reported.
- Jeffallan: hook and agent presence and data flows unresolved.
- Claude-BugHunter: `.githooks` purpose and sponsor relationships unresolved.
- Budget used: 6 of 15 tool calls (update_plan hook refused, ToolSearch, five WebFetch, Write). No installs, no commits, no repo reads.
