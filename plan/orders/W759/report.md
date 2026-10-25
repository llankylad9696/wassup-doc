# W759 report

- Result: Documentation crawl and usage-gap audit completed at HEAD `58cd9a59d41177af62610a5cadf66d8de28a1361`.
- Scope: Read-only engine inspection plus official documentation research; no engine code or production state changed.
- Crawl: 616 HyperFrames pages and 1,238 Remotion `/docs` pages, plus Remotion's 22 template and 58 Elements catalog pages, from official sitemaps. All 1,934 requests succeeded. `docs/index.md` lists each URL and fetch date, with a digest file for every page.
- CLI comparison: Inspected pinned HyperFrames 0.8.67 and npm latest 0.8.198 on 2026-10-25. The latest root CLI adds `open`, `catch-up`, `audio`, `history`, `clean`, and `models`; the pinned command set has no root commands absent from latest. Per-command long-option inventories are in `docs/hyperframes/cli-version-comparison.md`.
- Audit: `usage_gaps.md` records documented usage, engine use with file/line evidence, status, and sources for HyperFrames and Remotion; it answers catalog installation, templates/examples, data binding, render optimization, package purposes, and potential pipeline value.
- Validation: Documentation/index counts and worktree scope inspected; no tests run because the order is facts-only and forbids code changes.
- Changed paths: Only `plan/orders/W759/**`.
- Next permitted action: Return report to director; no dispatch or production action performed.
