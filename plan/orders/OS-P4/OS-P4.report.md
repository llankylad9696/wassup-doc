**Blocked by a P09 interface contradiction.** The schematic forbids changes to `build/tools/lib/p_stage_gates.mjs`, while requiring the P09 producer and gate to validate the same chapter-bed requirements and policy-bound silence inputs. The current gate rebuilds cues using beat-based requirements and profile silence settings, and does not receive the new policy or requirements. P09 cannot meet both contracts within the allowed file list.

I restored my in-progress edits; the worktree is clean. The five runnable acceptance commands I tried exited with the documented `spawn EPERM`. `test_p07_p10_contract.mjs`, also listed in the acceptance commands, is absent from this checkout.

OS-P4-READY-TO-SHIP: no