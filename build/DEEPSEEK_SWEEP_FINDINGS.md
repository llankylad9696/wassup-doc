# DeepSeek Sweep Findings

Append-only. Each entry is a candidate for Claude/the user to verify and act on -- DeepSeek cannot read the live repo state beyond the file text it was given, so verify before trusting.

## build/tools/audit_crossref.mjs -- 2026-08-05T10:18:39.845Z

- **[high, line 24] path traversal**: The EP argument from command line is used unsanitized in path.join with ROOT, allowing reading arbitrary files via '../' sequences.
  - Why: User-supplied EP like '../etc' would result in path.join(ROOT, 'scripts', '../etc', 'script.md') resolving outside intended directory, potentially exposing sensitive files.
- **[medium, line 63] logic**: Stat values are not normalized before comparison, while extracted numbers are normalized by stripping commas. This can cause false negatives for formatted numbers like '1,600'.
  - Why: If data.mjs stores stat.value as a formatted string (e.g., '1,600'), String() yields '1,600', but extractNumbers normalizes it to '1600', so they won't match, falsely flagging valid stats.
- **[low, line 26] logic**: readdirSync may return directories, and the code does not filter them out, leading to readFileSync on a directory, causing a crash.
  - Why: If a directory name matches the regex (e.g., 'EP001_script_v1.md' could be a directory if someone created it), the code attempts to readFileSync on it, throwing an error.

