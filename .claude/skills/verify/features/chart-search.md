# Chart search

The home page (`/`) searches every maimai DX chart by song title, alias or artist, lists the matching charts, and opens a chart page. `/search?q=...` is a permanent redirect to the same search on `/`.

## Sub-features

- `search-match` typing a query lists the matching charts.
- `search-empty` a query with no match lists nothing and hides the "Latest charts" shelf.
- `search-clear` the clear button restores the default chart list.
- `search-open` choosing a chart link opens its chart page.
- `search-redirect` `/search?q=halloween` redirects to `/` with the query kept.

## How to get to it (user POV)

- Open `/` and type in the `Search` textbox under the heading "Search charts".
- Follow an old `/search?q=...` link (301 to `/`).
- The `Home` link in the main navigation.

## Driving it with agent-browser

Preconditions: baseline from `README.md`; `S=.claude/skills/verify/scripts/verify.sh`; `eval "$($S env)"`; `AGENT_BROWSER_SESSION` and `AGENT_BROWSER_ARGS` exported.

Count charts in the results with `COUNT='document.querySelectorAll("main a[href*=\"/dx/\"],main a[href*=\"/std/\"]").length'`.

- **Open.** Run `$S open /` and `agent-browser snapshot -i`. The heading "Search charts" and a `textbox "Search"` are present. The default list is virtualized, so its size varies (16, 24 or 40 seen); do not assert on it.
- **Match.** Run `agent-browser find role textbox fill "halloween" --name Search`, then `$S poll "$COUNT" 4`. A snapshot shows `link "DX chart Happy Halloween BASIC 2.0"`, `ADVANCED 5.8`, `EXPERT 9.8`, `MASTER 13.5`.
- **Empty.** Run `agent-browser find role textbox fill "zzzqqxx" --name Search`, then `$S poll "$COUNT" 0`. `agent-browser eval 'document.querySelector("main").innerText.includes("Latest charts")'` prints `false`.
- **Clear.** Dismiss the data notice first: `agent-browser find role button click --name "Dismiss notification"` (skip if no toast shows; if the click is reported as covered, wait 2 seconds and retry), then `$S poll 'document.body.innerText.includes("Song data may be out of date")' false 15` so its exit animation no longer covers the box. Run `agent-browser find role button click --name "Clear search"`. The textbox is empty and `$S poll "$COUNT > 4" true` passes: the default list is back.
- **Open a chart.** Fill `halloween` again, wait for `$COUNT` 4, then `agent-browser find role link click --name "DX chart Happy Halloween MASTER 13.5"`. `$S poll 'location.pathname' /songs/dsng_295323ty92/dx/master` passes and `agent-browser get title` contains `Happy Halloween` and `DX MASTER` (the exact title format differs with and without a backend).
- **Redirect.** Run `$S open /search?q=halloween`, then `agent-browser get url`. It ends at `/` (the query stays in the URL; check the textbox value and `$COUNT` after hydration).
- **Proof.** After "Match", run `agent-browser snapshot -i > "$EVIDENCE_DIR/search/after.txt"` and `agent-browser screenshot "$EVIDENCE_DIR/search/after.png"`; keep the `poll` output in `notes.md`.

## Gotchas

- The "Song data may be out of date" toast floats over the search box's clear button and blocks the click (`Element ... is covered by <div.go...>`). Dismiss it before `Clear search`.
- Refs (`@e23`) change on every snapshot and between visits; address the box with `find role textbox ... --name Search`.
- Results update after a short debounce; poll the count rather than sleeping a fixed time on slow cold starts.
- There is no "no results" message; empty is the absence of chart links and of the "Latest charts" shelf.
- The chart list is virtualized: the count is the rendered window, not the number of matches. Use specific queries.
- Counts depend on the built-in catalog snapshot (`packages/dxdata/snapshot.json`). If `halloween` stops returning 4, check the catalog before assuming search broke.
- `AGENTS.md`: the home page's search state is client-side; do not assert on the server-rendered HTML for results.
