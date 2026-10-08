OS-P6 is blocked before implementation by two unresolved admission requirements:

- The pinned Codex CLI is absent from this worktree (`build/runtime/tools/codex-cli` does not exist), so `--output-schema` support cannot be verified on the pinned launcher as the schematic requires.
- No defined interface supplies current, account-bound evidence that CLI authentication is valid and the incremental charge is zero. Existing account discovery checks for local auth files; that does not prove either condition.

I made no changes and did not run the acceptance commands or make provider calls. `git status` was clean.

OS-P6-READY-TO-SHIP: no