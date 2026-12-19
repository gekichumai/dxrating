# Internal level tables

`/constants` lists the levels (10 to 15, with + variants) and each `/constants/<level>` page groups every chart of that level by its internal level (for example 14.5, 14.4, ...). Rows link to chart pages.

## Sub-features

- `levels-index` `/constants` links every level table.
- `level-sections` a level page has one section per internal level, highest first, with a jump navigation.
- `level-switch` the "Other levels" navigation moves between level pages.
- `level-open-chart` a chart entry opens its chart page.
- `level-view-toggle` `Covers` and `Table` switch the presentation.

## How to get to it (user POV)

- The `Internal levels` card in the "Explore" list on `/`.
- Open `/constants` or `/constants/14` directly.

## Driving it with agent-browser

Preconditions: baseline from `README.md`; `S=.claude/skills/verify/scripts/verify.sh`; open pages with `$S open <path>`.

- **Index.** Run `$S open /constants`. The h1 is `maimai DX Internal Level Tables` and links to `/constants/15`, `/constants/14p`, `/constants/14` ... `/constants/10` exist.
- **Level page.** Run `$S open /constants/14`. Title `maimai DX Lv.14 Constant Table (14.0–14.5) - DXRating`; h1 `maimai DX Lv.14 Internal Level Table`; navigation `Jump to an internal level` has `14.5` ... `14.0`; region `Internal level 14.5` lists chart links such as `Abstruse Dilemma DX MASTER14.5`.
- **Switch level.** Run `agent-browser find role link click --name "Lv.13+"`. The URL ends `/constants/13p` and the h1 names Lv.13+.
- **Open chart.** On `/constants/14` run `agent-browser find role link click --name "Aegleseeker DX MASTER14.5"`. The URL is a `/songs/<id>/dx/master` chart page for Aegleseeker.
- **Table view.** Run `agent-browser find role button click --name Table`. The sections render as tables; `Covers` restores cover art.
- **Proof.** Snapshot and screenshot of `/constants/14` plus the URL after opening a chart, in `$EVIDENCE_DIR/internal-levels/`.

## Gotchas

- Chart names in the link text include the chart type and the level (`Aegleseeker DX MASTER14.5`), with no space before the level.
- The page is built from the catalog snapshot; the set of charts per section changes with each catalog update, so assert on structure (sections, order) and on one stable chart, not on counts.
- Long pages scroll; use `agent-browser scrollintoview` before screenshots of lower sections.
