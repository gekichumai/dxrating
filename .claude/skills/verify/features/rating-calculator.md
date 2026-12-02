# Single-chart rating calculator

`/tools/rating` computes the rating a chart awards for an achievement, the lowest achievement that reaches a target rating, and a rating table around an internal level. It works fully offline in the browser and needs no account.

## Sub-features

- `rating-for-achievement` internal level and achievement give a rating and rank.
- `achievement-for-rating` internal level and target rating give the lowest achievement.
- `rating-table` a table of ratings per achievement and nearby internal levels.

## How to get to it (user POV)

- Open `/tools/rating` directly.
- Follow `Single-chart rating calculator →` from `/rating`.

## Driving it with agent-browser

Preconditions: baseline from `README.md`; `S=.claude/skills/verify/scripts/verify.sh`; open pages with `$S open <path>`.

- **Open.** Run `$S open /tools/rating` and `agent-browser snapshot -i`. Heading "Single-chart rating calculator"; regions `Rating for an achievement`, `Achievement for a rating`, `Rating table`; defaults are internal level `13.0`, achievement `100.5`, target rating `280`.
- **Rating for an achievement.** The region has two textboxes both named `Internal level` and `Achievement`; take the refs from the snapshot (the first `Internal level` and `Achievement` belong to this region). Run `agent-browser fill <ref> 14.0` and `agent-browser fill <ref> 100.5`. The page shows the `status` text `Rating: 315 SSS+`.
- **Lower rank.** Set `Achievement` to `99.5` with level `14.0`. The status reads `Rating: 293 SS+`.
- **Achievement for a rating.** The second region's textboxes default to level `13.0` and `Target rating` `280`. Read the region text with `agent-browser eval '[...document.querySelectorAll("section,[role=region]")].filter(r=>/Achievement for a rating/.test(r.innerText)).map(r=>r.innerText.replace(/\n+/g," | ")).slice(-1)[0]'`. It ends with `Achievement needed | 100.0000%`.
- **Table cross-check.** In `Rating table` with level `13.0`, the cell for row `100%` and column `13.0` is `280`; it must equal the target above (the table and the solver agree).
- **Proof.** Screenshot and `snapshot` of the page after the fills, plus the status text, in `$EVIDENCE_DIR/rating-calculator/`.

## Gotchas

- The three regions repeat the label `Internal level`; scope by region or by the order in the snapshot, never by label alone.
- The result is a live `status` region, not a button result; there is nothing to submit.
- Rating values depend on the coefficient table in `packages/maimai-domain`. When the game's formula changes, update the expected numbers here from the page's own rank table at `/rating` rather than from memory.
- `Achievement` accepts the percent value (100.5), not the 1/10000 integer.
