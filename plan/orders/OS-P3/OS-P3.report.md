Implemented OS-P3 within the schematic’s file scope. P04 now preserves resolved request identity and fans out NASA results with exact manifest lookup; P05 records pair-bound evidence and uses measured media checks; P06 maps recovery by `gapId` and emits the validated overlay option set.

All four acceptance files passed when run directly with Node, and `git diff --check` passed. The specified `node --test` commands hit the documented `spawn EPERM` limitation. No commit was made.

OS-P3-READY-TO-SHIP: yes