Implemented rows 8, 9, 10’s seam QA, 11, and D1 in `.worktrees/W135`.

- Added locked-storyboard gates for shot length and visual variety, evidence refresh, route endpoints, chart timing, place locators, earned hero payoffs, audio accents, and transition seams. D1 now requires sourced stakes and a moving hero treatment within the cold open.
- Carried canonical script metadata through storyboard authoring and cycle lock.
- Added reusable brand components and layout checks; improved map labels and source credit, and enabled map locator/route treatments after fixture proof.

Focused tests and the GPU treatment fixture passed. `npm run test:affected -- --base HEAD` passed; all 37 protected CRITICAL tests passed individually. Syntax checks for all 13 touched JavaScript files and `git diff --check` passed. No commits made.