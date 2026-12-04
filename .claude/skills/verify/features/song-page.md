# Song and chart pages

A song page (`/songs/<songId>`) lists every chart of one song with level, internal level, note counts and the user's score. A chart page (`/songs/<songId>/<dx|std>/<difficulty>`) shows one chart: difficulty tabs, internal level history, details and score entry.

## Sub-features

- `song-charts` the song page lists all charts with internal levels and note counts.
- `chart-tabs` the chart page has one tab per difficulty and marks the open one.
- `chart-details` the chart page shows genre, artist, version, BPM, designer and note counts.
- `chart-back` the `Back` link and `All charts of this song` link navigate between the two pages.

## How to get to it (user POV)

- Choose a result in chart search (see `chart-search.md`).
- Open a cover in the "Latest charts" shelf on `/`.
- Choose a row in an internal level table (`internal-levels.md`).
- Go directly to a URL.

## Driving it with agent-browser

Preconditions: baseline from `README.md`; `S=.claude/skills/verify/scripts/verify.sh`; open pages with `$S open <path>`. Fixtures: song `dsng_295323ty92` (Happy Halloween) and song `dsng_mrw93jj9sk` (POP TEAM EPIC).

- **Song page.** Run `$S open /songs/dsng_mrw93jj9sk`. The title is `POP TEAM EPIC – maimai DX · ... | DXRating`, the heading "POP TEAM EPIC" is level 1, and the region `All charts` has a table whose first row cell is `DX BASIC ...` with level `3` and internal level `3.0`.
- **Chart page.** Run `$S open /songs/dsng_295323ty92/dx/master`. The title contains `Happy Halloween` and `DX MASTER`; `tab "MASTER"` is `[selected]`; regions `Chart`, `Internal level history` and `Details` exist; Details shows Genre `niconico＆ボーカロイド`, Artist `Junky feat. 鏡音リン`, Version `MAGiCAL`, BPM `120`, Notes `417`.
- **Tabs.** Run `agent-browser find role tab click --name EXPERT`. `agent-browser get url` ends in `/dx/expert` and `tab "EXPERT"` is selected.
- **Back to song.** Run `agent-browser find role link click --name "All charts of this song"`. The URL is `$WEB_URL/songs/dsng_295323ty92` and the `All charts` region lists four DX charts.
- **Proof.** Save `snapshot -i` and a screenshot of the chart page after the tab switch under `$EVIDENCE_DIR/song-page/`, with the URL before and after.

## Gotchas

- Without a backend the notice "Song data may be out of date" is shown; ignore it.
- "My score" cells show `—` because a fresh browser has no local save. The Playwright spec `apps/web/e2e/layout-overflow.spec.ts` seeds one in localStorage; do not seed state by hand to make a recipe pass.
- Chart pages for charts not in the selected game version/region show "Not available in any region" labels; that is data, not a failure.
- Tab changes are client-side navigations; re-snapshot after clicking.
