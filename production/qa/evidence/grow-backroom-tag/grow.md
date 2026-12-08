# Grow record: backroom-tag

The one-shot in `prototypes/backroom-tag/` (tag `one-shot/backroom-tag`, five accepted
iterations) grown into a web project at the project root on 2026-12-09. The original is untouched.

| Step | What | Result |
|---|---|---|
| 1 | Reference: the same-seed scripted run, twice, on the one-shot | `exact yes` (`reference.tsv`, `reference-again.tsv`) |
| 2 | Copy into the Vite layout, still JavaScript | `match yes` (`copy.tsv`) |
| 3 | TypeScript, strict; the map, the random source and the small formulas moved to `src/game/` | `tsc --noEmit` clean; `match yes` (`typescript.tsv`) |
| 4 | Tests | Vitest 15 of 15; Playwright 2 of 2. The no-dead-end rule was broken once (`<= 2` to `<= 1`): its test failed, and the rule was restored |
| 5 | Checks | `npm run build` ok; `test-run.sh web`: `web:pass`, 17 passed, 0 failed; `npm run smoke` 1 of 1 |

Seen in: `typescript.png`, beside `reference.png`: the same frame (results screen, 패배, 2:44,
the predator over the food in the yellow corridor).

Replayed inputs: `replay.args` (Enter, then runs, turns and five teleports over 3600 steps, CPU mid).

**NOT ASSESSED:** how it feels in the hand (the camera turn, the timing of a kick) on the grown
build, which no scripted run judges; a gamepad; the tweak panel on the dev server.

**Still `Loose`:** nothing. No `any` in `src/`. Two casts remain in `src/main.ts`: the runner's
drawing parts are attached as non-enumerable properties (so a check's state stays plain numbers),
and `?scene=` is taken as a scene name.

**Left in `src/main.ts`:** the runners' movement, the teleport plan, the CPU and the camera still
sit beside the drawing, because they work on three.js vectors. Moving them into `src/game/` is
the next refactor a feature that touches them should make.
