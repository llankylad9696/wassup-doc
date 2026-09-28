# Undefined identifier repair ledger

Source locations below are from the initial full scan before repairs. One row records each unresolved reference. Browser-evaluation globals are allowed only for the two audited render tools that pass callbacks into a browser context.

| Original finding | Repair |
| --- | --- |
| `build/tools/fetch_history_media.mjs:134:24` `YOUTUBE_POLICY` | Bind the resolved policy at module scope and assign it when the CLI starts, so top-level helpers resolve it while imports stay side-effect free. |
| `build/tools/fetch_history_media.mjs:1844:40` `item` | Read the item from the current media plan by allocation name before using its YouTube purpose. |
| `build/tools/fetch_history_media.mjs:1844:61` `item` | Same missing plan-item binding as the preceding reference. |
| `build/tools/fetch_history_media.mjs:1844:81` `item` | Same missing plan-item binding as the preceding reference. |
| `build/tools/fetch_history_media.mjs:2182:45` `loadDiskBudgetConfig` | Import the disk-budget configuration reader used by the existing consume-and-evict step. |
| `build/tools/lib/capability_lease.mjs:172:18` `liveEngineHash` | Call the existing `computeLiveEngineHash` helper. |
| `build/tools/llm_review_media.mjs:327:19` `buildS15ParentAssignmentSnapshot` | Import the existing parent-assignment snapshot builder. |
| `build/tools/llm_review_media.mjs:328:29` `persistS15ParentAssignmentSnapshot` | Import the existing parent-assignment snapshot writer. |
| `build/tools/llm_review_media.mjs:332:23` `reconstructCanonicalS15ParentAssignment` | Import the existing canonical parent-assignment reconstruction helper. |
| `build/tools/llm_review_media.mjs:3625:3` `writeExactSuccessorSidecars` | Remove the undefined invocation; the current selection document is already flushed, and this helper has no implementation in the review module. |
| `build/tools/measure_media_geometry.mjs:484:94` `floorRatio` | Compute the configured ratio once at module scope; per-asset measurements and the summary now share it. |
| `build/tools/fetch_history_media.mjs` S14 strip-progress restore accepted every saved candidate key | Restore only S14-owned annotation fields on a disposable batch clone; merge those annotations into the sealed S12 payload only after its hash still matches. |
| `build/tools/fetch_history_media.mjs` S14 per-candidate materialization catch recorded every thrown error as `reviewSkipped` | Only typed provider/content errors remain per-candidate skips; all other materialization failures carry `engine-defect` and fail S14. |

The legacy S14 `sourcingKeyOf` identity digest remains `309992632d6c023184e0d1da17df62ded7224cffff706b1ab9651249d0e942c7` before and after the repairs. No Video 1 episode artifact or runtime state was changed in this worktree.
