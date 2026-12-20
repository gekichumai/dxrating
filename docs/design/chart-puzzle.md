# Daily "Guess the Chart" Puzzle (猜谱面)

Status: **design settled for dark-launch implementation; public launch awaits owner sign-off** (gekichumai/meta#144).

Measurements below were run on the real local corpus (`SDEZ 1.70.00` + `musicxmls/primary` + `packages/dxdata/dxdata.json`) on 2026-12-20, and rendered PNG excerpts were visually inspected across light/dark themes and multiple chart archetypes before settling the layout and renderer rules. Official chart data and images of official charts never enter this repository.

## 1. Goals & Constraints

- **Daily puzzle alongside the daily song puzzle** (gekichumai/meta#99): one chart excerpt per UTC+8 day, deterministic across backend replicas with no database table.
- **Zero full charts off the operator machine**: full chart files never enter git, CDN, backend, web, or iOS. Only compact 4-bar excerpts (≤10% of each chart, ticks rebased to `0`) reach an encrypted pool; clients receive only rasterized PNG images.
- **No answer leakage**: URLs, HTTP headers, PNG metadata, and responses never contain song IDs, music IDs, measure numbers, or BPM axes before the puzzle finishes.
- **Dark launch by default**: gated behind default-OFF feature flags across backend, web, and iOS. Launching publicly is an explicit owner decision.

## 2. Measured Corpus Results

Running `chart-export` (`dxdata-assembly-line`) followed by excerpt selection and pool packaging on the local corpus:

- `chart-export --filter all`: 6,785 joined charts exported in ~4 s with 0 parse failures.
- **Candidate songs**: 1,304 songs qualify for the daily song puzzle (guessable, has BPM, MASTER playable on JP/INTL/CN). 10 have a hardest MASTER chart missing from one of those three regions and 1 has no chart file, leaving **1,293** candidate charts.
- **Selection coverage** (forward 4-bar layout with hold/slide-bridged gap check):
  - **1,281 / 1,293** songs (99.1%) have ≥1 accepted excerpt; **1,254** have 3 spaced excerpts.
  - **51,146 / 113,308** candidate 4-bar windows pass all checks.
  - **12** songs are rejected (mostly sparse low-note early charts, extreme tempo shifts, or very high-BPM charts whose 2-bar duration falls under 1.5 s).
- **Excerpt size**: median 2-bar core has 24 objects over 2.8 s; median 4-bar wide excerpt has 43 objects over 5.7 s (~6% of the chart, hard-capped at ≤10%).
- **Encrypted pool size**: 1,281 songs / 3,802 excerpts serialize to ~10.3 MiB raw JSON → **676,152 bytes** (~660 KiB) gzipped (level 9) + AES-256-GCM encrypted.
- **Render speed & PNG size** (`sharp` rasterizing font-free SVG):
  - `1200 × 600` (2-bar core): 10–16 KB PNG, 20–40 ms.
  - `1200 × 1160` (4-bar wide): 18–37 KB PNG, 45–66 ms.

### Visual Inspection Findings

Six real rendered charts spanning high-density 14+ taps/holds (`PANDORA PARADOXXX`), touch waterfalls (`系ぎて`), mixed slides/breaks/EX (`ジングルベル`, `ハッピーシンセサイザ`), classic STD (`Garakuta Doll Play`), and level 12 (`True Love Song`) were inspected across light and dark themes:

1. **Readability confirmed**: the horizontal 8-lane piano-roll staff is immediately recognizable to rhythm-game players while sharing zero visual language with the circular arcade UI.
2. **Fixes applied from inspection**:
   - **Forward 4-bar continuation**: the initial draft split the 2-bar core across two rows (`[bar-1..bar+1]` and `[bar+1..bar+3]`), forcing the player to re-orient after unlocking the 4-bar hint. The settled layout puts **bars 1–2 (exact core) on row 1** and **bars 3–4 (seamless continuation) on row 2**.
   - **Touch diamond clipping**: D1/E1 touch diamonds above lane 1 nearly clipped the top edge; increasing vertical padding (`TOP = 60`, `clipPath` margin `±28 px`) gives clean breathing room.
   - **Bar-boundary star clipping**: stars on beat 1 of a bar extended past `PADX - 16`; widening horizontal clip bounds to `PADX - 24` eliminates edge clipping.
   - **Center touch distinction**: `C`-area touch notes shared the same Y position as D5/E5 between lanes 4 and 5; adding a centered inner dot inside `C` diamonds separates them cleanly.

## 3. Source & Encrypted Pool Architecture

1. **Offline extraction CLI** (`apps/backend/scripts/chart-puzzle/build-pool.ts`, backed by pure modules in `apps/backend/src/services/chart-puzzle/`):
   - Reads `chart-export` output and `dxdata.json` from local paths outside git.
   - Evaluates every candidate chart's windows, selects up to 3 top-scoring excerpts spaced ≥8 bars apart, rebases all ticks so each excerpt starts at tick `0` (stripping absolute measure numbers and timestamps), and drops all chart data outside those 4 bars.
   - Compresses with `gzip` and encrypts with `AES-256-GCM` (`['DXCP' (4B) || version=1 (1B) || 12-byte IV || ciphertext || 16-byte auth tag]`) using a 32-byte key (`CHART_PUZZLE_POOL_KEY`, encoded as 64 hex chars or 32-byte base64), writing `pool.v1.enc`.
2. **Distribution & Immutability**:
   - Operator uploads `pool.v1.enc` to Cloudflare R2 (`galvinr2:dxrating-assets/chart-puzzle/pool.v1.enc`, served at `https://shama.dxrating.net/chart-puzzle/pool.v1.enc`).
   - Pool files are immutable per versioned filename (e.g. `pool.v1.enc`, `pool.v2.enc`): a pool refresh publishes a new versioned URL and updates `CHART_PUZZLE_POOL_URL` in a coordinated deploy between UTC+8 puzzle days so replicas never split on a running day's answer or cached PNG.
   - Backend loads the encrypted blob lazily on first enabled request (from `CHART_PUZZLE_POOL_URL`, default R2 URL, or `CHART_PUZZLE_POOL_FILE` for local dev/tests), decrypts in memory with `CHART_PUZZLE_POOL_KEY`, and caches the parsed pool.
   - Neither git nor the unencrypted CDN ever stores chart note data.

## 4. Excerpt Selection, Checks & Test Corpus

Each candidate window spans 4 consecutive measures `[a, m1, b, m2, w1]`:
- **Core**: `[a, b]` (bars 1–2)
- **Continuation**: `[b, w1]` (bars 3–4)
- **Wide**: `[a, w1]` (bars 1–4)

### Rejection Rules

A window is rejected if any condition holds:

| Check | Condition | Rationale |
| --- | --- | --- |
| `intro` | Core starts in first 10% of chart (`pos0 < 0.10`) | Avoids empty/generic intros |
| `outro` | Wide ends in last 5% of chart (`pos1 > 0.95`) | Avoids sparse outros and final holds |
| `too_few_notes` | `< 12` objects in core | Prevents trivial/sparse excerpts |
| `empty_bar` | `< 4` objects in bar 1 or bar 2 | Prevents one dense bar + one dead bar |
| `thin_context` | `< 2` objects in bar 3 or bar 4 | Ensures wide hint adds real information |
| `long_gap` | Unfilled gap `> 192` ticks (½ bar) inside core | Ongoing holds and slides bridge gaps; dead air is rejected |
| `sparse` | Core density `< 2.5` objects/s | Filters slow empty passages |
| `below_average` | Core density `< 0.9 × chartAverageNps` | Prefers active sections over quiet bridges |
| `one_kind` | `< 2` distinct kinds in core (`tap`, `hold`, `slide`, `touch`, `break`) | Ensures visual variety |
| `few_places` | `< 4` distinct button/touch placements in core | Rejects repetitive single-button jacks |
| `tempo_change` | Any BPM change `> 5%` inside `[a, w1]` | Keeps bar grid visually faithful without revealing BPM shifts |
| `duration` | Core lasts `< 1.5 s` or `> 7.0 s` | Rejects ultra-fast 2-bar blurs and ultra-slow drags |
| `too_much_of_chart` | All serialized objects in the 4-bar excerpt (including carry-in holds/slides) exceed `10%` of total chart objects | Hard per-excerpt cap (copyright & spoiler mitigation); overlapping holds are clamped and out-of-window slide legs are dropped |
| `not_unique` | Core signature appears in another song's MASTER/Re:MASTER | Guarantees the excerpt isn't a generic pattern shared verbatim |

### Ranking & Multi-Excerpt Selection

Accepted windows are scored by `0.45 × percentile(nps) + 0.35 × percentile(beatIdf) + 0.20 × (min(kinds, 4) - 1) / 3`, where `beatIdf` rewards rare one-beat shapes across the corpus. Up to **3** excerpts are kept per song greedily in descending score order with a minimum separation of **8 bars**.

### Synthetic Accept/Reject Test Corpus

Unit tests live in `apps/backend/src/services/chart-puzzle/select.test.ts` using **100% synthetic** charts constructed in code (zero official chart data):
- **5 accept cases**: dense mixed climax, DX touch waterfall, hold-bridged gap (>192 ticks covered by hold), slide-bridged gap (>192 ticks covered by slide), multi-excerpt spacing (≥8 bars apart).
- **15 reject cases**: one targeted synthetic chart per rejection rule (`intro`, `outro`, `too_few_notes`, `empty_bar`, `thin_context`, `long_gap`, `sparse`, `below_average`, `one_kind`, `few_places`, `tempo_change`, `duration` too short, `duration` too long, `too_much_of_chart`, `not_unique`).

## 5. Rendering, Sizes & Caching

### Visual Design

- **Abstract horizontal staff**: 8 rows (`1`–`8` top to bottom), time flows left to right across 2 bars per system.
- **No game art or fonts**: button labels `1`–`8` are geometric SVG paths (zero system font dependencies in `sharp`). Distinct shapes and colorblind-conscious palette for taps (circle), holds (rounded pill), slides (dashed wait + solid Bezier/ring/fan path + open end ring), touch taps (diamond, center dot for `C`), breaks (hexagon + crimson accent), and EX notes (outer halo). Vertical chord bars connect simultaneous onsets.
- **No BPM/timing spoilers**: only bar and quarter-beat lines are drawn; no seconds, measure numbers, or BPM text.
- **Localized legend**: rendered in client UI (web & iOS) below the image so only 4 PNGs exist per day regardless of locale.

### Image Sizes

One canonical retina resolution serves both web and iOS (high cache hit ratio, ~3.1× on iPhone 390 pt, ~1.7× on web desktop `3xl` card):

| Stage | Dimensions | Aspect | Typical Size |
| --- | --- | --- | --- |
| `core` (2 bars) | `1200 × 600` | `2 : 1` | 10–16 KB |
| `wide` (4 bars, 2 systems) | `1200 × 1160` | `~1.03 : 1` | 18–37 KB |

Both stages render in `light` and `dark` themes → **4 PNGs per puzzle day**.

### Caching

- **Backend in-memory LRU**: caches rendered PNG buffers keyed by `${poolHash}:${puzzleNumber}:${stage}:${theme}`, max 32 entries (~1 MB max RAM). Renders at most 4 images per day per backend instance.
- **HTTP headers, CORS & Rollback** on `GET /api/v1/chart-puzzle/image/{number}/{stage}/{theme}`:
  - **CORS, CSP & credential-free fetch**: routed through the credential-free `publicList` (`Access-Control-Allow-Origin: *`, no credentials) CORS policy in `packages/api-contract/src/http-surface.ts`. The web CSP (`apps/web/src/setup/security-headers.ts`) allows `${backendOrigin}/api/v1/chart-puzzle/image/` (including `https://miruku.dxrating.net/api/v1/chart-puzzle/image/` in production) in `img-src` alongside `connect-src`. The web client renders both `core` and `wide` PNGs with `<img src="..." crossOrigin="anonymous" />` (HTML potential-CORS request with `same-origin` credentials mode — omits cross-origin cookies that a bare `<img>` can attach, pairs with `Access-Control-Allow-Origin: *`, and never uses a credentialed API fetch). Because `crossOrigin="anonymous"` sends `Origin`, Cloudflare's default cache key partitions by `Origin` unless a Cache Rule omits `Origin`; all `https://dxrating.net` web players share one edge entry, and native iOS (`CachedRemoteImage`, no `Origin` header) shares one entry.
  - Invalid `number < 1`, invalid `stage`/`theme` → `400`/`404` with `Cache-Control: no-store`.
  - `number > todayNumber` or feature disabled → `404` with `Cache-Control: no-store`.
  - Pool or `CHART_PUZZLE_POOL_KEY` unavailable while enabled → `503` with `Cache-Control: no-store` (never edge-cached).
  - `number <= todayNumber` → `200 image/png`, `Cache-Control: public, max-age=3600, s-maxage=86400`, `ETag` (SHA-256 prefix of PNG bytes), `X-Content-Type-Options: nosniff`, stripped PNG metadata (no EXIF/tEXt/iTXt chunks).
  - **Kill-switch withdrawal**: flip `CHART_PUZZLE_ENABLED=off` so the origin returns `404` (`Cache-Control: no-store`), then run a Cloudflare prefix purge on `miruku.dxrating.net/api/v1/chart-puzzle/image/` to clear edge-cached PNGs immediately. Visitors who already hold a fresh browser copy may still see it until `max-age=3600` (up to 1 hour) expires; without an edge purge, edge copies expire within `s-maxage=86400` (24 hours).
- **Daily answer pinning**: matches `daily-puzzle.ts` — keyed HMAC derived from `BETTER_AUTH_SECRET` (`dxrating chart-puzzle answer v1`, distinct from `CHART_PUZZLE_POOL_KEY`) over candidate songs present in the pool, excluding the same day's song-puzzle answer so players never get the same song twice on one day. A second hash selects which of the song's up to 3 excerpts is used. Pinned in memory (`MAX_PINNED_ANSWERS = 16`).

## 6. Gameplay & Progressive Hint Order

Players have **8 guesses** (`DAILY_PUZZLE_MAX_GUESSES`), guessing songs via the same search input and 5-clue comparison board (`genre`, `version`, `bpm`, `level`, `artist`) as the daily song puzzle, plus chart-specific progressive unlocks returned with each guess:

| Wrong guesses | Unlocked clue | Notes |
| --- | --- | --- |
| **0** (start) | **2-bar core excerpt image** | Pure chart reading; no text clues |
| **2** (before guess 3) | **4-bar wide excerpt image** | Row 1 = exact core; row 2 = bars 3–4 continuation |
| **4** (before guess 5) | **Sheet metadata**: chart type (`STD`/`DX`) + level label (e.g. `13+`, `14`) | Never reveals decimal internal level |
| **6** (before guess 7) | **Song metadata**: genre + 20-BPM band (e.g. `160–179`) | Broad band, narrows final 2 attempts |

On solve or guess 8, the response reveals `{ songId, type, difficulty, level }`, showing the song card (linking to the song hub) and share text (emoji grid with no song spoiler, separate storage key `dxrating-chart-puzzle` and independent streak).

### Trust Model: Server Guarantees vs. UI Progression

Like the existing accountless daily song puzzle (`daily-puzzle.ts`), the chart puzzle stores **no server-side playthrough state or database table**:

- **Server-enforced guarantees**: future puzzles (`number > todayNumber`) are rejected with `404`; the feature flag (`CHART_PUZZLE_ENABLED=off`) blocks all routes with `404`; full charts never leave the operator's machine; and `today` / `image` responses reveal zero song IDs, chart IDs, measure numbers, or PNG metadata.
- **UI-enforced progression (not server-verified per player)**: progressive unlocks in normal web and iOS play — revealing the `wide` image after 2 wrong guesses, text hints after 4 and 6 wrong guesses, and the terminal answer on guess 8 — are **client/UI progression rules**. Specifically, `POST /chart-puzzle/guess` trusts the client-supplied `attempt` number (identical to `dailyPuzzle.guess`), and `GET /chart-puzzle/image/{number}/wide/{theme}` is publicly cacheable for any open puzzle (`number <= todayNumber`) so edge caching stays shared and stateless. A user who manually crafts HTTP requests with a higher `attempt` or fetches the `wide` URL early can bypass UI pacing, just as they can on the existing daily song puzzle.

## 7. Private API Contract & Feature Flags

Routes live under `packages/api-contract/src/private/chart-puzzle.ts` (`tags: ['internal', 'chart-puzzle']`, accountless like `dailyPuzzle`):

- `GET /api/v1/chart-puzzle/today` → `{ number, date, nextPuzzleAt, maxGuesses }`
- `POST /api/v1/chart-puzzle/guess` → input `{ number, songId, attempt }`, output `{ feedback, hints: { wideAvailable, sheet: { type, level } | null, song: { genre, bpmBand } | null }, answer: { songId, type, difficulty, level } | null }`. Progressive hints unlock on wrong guesses (`!feedback.solved`): `wideAvailable` at `attempt >= 2`, `sheet` at `attempt >= 4`, `song` at `attempt >= 6` (and remain populated on subsequent guesses). As documented in §6, `attempt` is client-supplied and progression is a UI pacing rule for normal play.
- `GET /api/v1/chart-puzzle/image/{number}/{stage}/{theme}` (`stage: 'core' | 'wide'`, `theme: 'light' | 'dark'`) → `image/png` binary stream (direct Hono route under credential-free `publicList` CORS policy, fetched via `<img src crossOrigin="anonymous">` on web with `${backendOrigin}/api/v1/chart-puzzle/image/` permitted in `img-src` by `apps/web/src/setup/security-headers.ts` and `CachedRemoteImage` on iOS, never exposes song/chart identifiers).

### Feature Flags (All Default OFF)

- **Backend**: `CHART_PUZZLE_ENABLED` (`'on' | 'off'`, default `'off'`). When `'off'`, all three routes return `404 NOT_FOUND` and the pool is never fetched.
- **Web**: `VITE_CHART_PUZZLE_ENABLED` (default unset / `'false'`). When off, no navigation link or entry point is shown, and `/daily/chart` renders an unavailable state without calling the backend.
- **iOS**: `ChartPuzzleFeatureFlag.isEnabled` (default `false`). Keeps the screen and entry points hidden in production and TestFlight until explicitly enabled by the owner.

## 8. Analytics Events

All new events follow the `daily_puzzle_*` schema (no existing events are modified):

| Event | Properties |
| --- | --- |
| `chart_puzzle_viewed` | `{ puzzle_number, status: 'new' \| 'playing' \| 'solved' \| 'failed', entry }` |
| `chart_puzzle_guessed` | `{ puzzle_number, attempt, solved, stage: 'core' \| 'wide' }` |
| `chart_puzzle_guess_failed` | `{ puzzle_number, attempt, error_kind }` |
| `chart_puzzle_finished` | `{ puzzle_number, solved, guess_count, streak, used_wide }` |
| `chart_puzzle_hint_unlocked` | `{ puzzle_number, hint: 'wide' \| 'sheet' \| 'song', attempt }` |
| `chart_puzzle_stage_toggled` | `{ puzzle_number, stage: 'core' \| 'wide' }` |
| `chart_puzzle_shared` | `{ puzzle_number, outcome: 'shared' \| 'copied' \| 'failed' \| 'opened', target: 'native' \| 'copy' \| 'x' }` |
| `chart_puzzle_answer_opened` | `{ puzzle_number }` |

## 9. Risk Assessment: App Store Review & Copyright

### App Store Review & Privacy ("No Gameplay Content")

- DXRating is an information and reference utility; `PrivacyInfo.xcprivacy` must **never** declare Gameplay Content.
- UI copy and release notes must frame the feature as a **daily chart-pattern quiz / study challenge**, never a rhythm game, chart player, or simulator.
- No audio, no timing/hit judgement, no interactive playfield, and no game assets are included.

### Official Chart Excerpts — Case For vs. Against

**Case for launching:**
- **Minimal excerpt**: 2 bars initially (~2.8 s, ~3% of chart) and 4 bars maximum (~5.7 s, ~6% median, hard-capped ≤10% of chart objects per served excerpt). Only one excerpt is ever rendered on a given day; the server-only encrypted pool stores up to 3 spaced candidate excerpts per song (≤30% aggregate across the 3 encrypted candidates, never served together to a player). Unplayable as a chart and cannot substitute for the game.
- **Abstracted notation**: custom horizontal 8-lane diagram using our own geometric shapes and colors; zero SEGA art, fonts, circular ring, or audio.
- **Data hygiene**: zero official chart data in public git; only pre-sliced 4-bar excerpts in an AES-256-GCM encrypted pool; clients receive only rasterized PNGs.
- **Transformative quiz/reference use**: analogous to 2-bar sheet-music incipits in music identification quizzes.

**Case against / residual risks:**
- **Proprietary origin**: excerpts are mathematically derived from official `.ma2` files extracted from arcade packages. Under Japanese Copyright Act (Article 32 quotation has stricter boundaries than US fair use), reproducing portions of proprietary game data carries non-zero legal risk if SEGA objects.
- **Takedown exposure**: hosting derived chart excerpts on R2 (even encrypted and sliced) could draw a takedown request.
- **App Review sensitivity**: reviewers unfamiliar with maimai may still scrutinize a visual "guess the chart" mode if screenshots look game-like.

**Mitigation**: everything ships behind default-OFF flags. Public launch is an explicit owner decision after reviewing the risk trade-off.

## 10. One-Way Doors & Owner Actions

No new database table and no public API contract are required. Before launching publicly, the owner must explicitly execute:

1. **Decision**: approve public launch after reviewing §9 (copyright & App Review risk).
2. **Operator pool build & R2 upload** (on the owner's Mac, where local game packages live):
   - Run the extraction CLI to build `pool.v1.enc` with a freshly generated 32-byte `CHART_PUZZLE_POOL_KEY`.
   - Upload `pool.v1.enc` to `galvinr2:dxrating-assets/chart-puzzle/pool.v1.enc`.
3. **Production secrets & flags**:
   - Set `CHART_PUZZLE_POOL_KEY` (and optionally `CHART_PUZZLE_POOL_URL`) in Coolify backend environment.
   - Flip `CHART_PUZZLE_ENABLED=on` on backend, `VITE_CHART_PUZZLE_ENABLED=true` on web, and `ChartPuzzleFeatureFlag.isEnabled = true` on iOS when ready to launch.

## 11. Decisions

| # | Decision | Status | Rationale |
| --- | --- | --- | --- |
| D1 | Encrypted excerpt-only pool on R2 (`pool.v1.enc`, AES-256-GCM + gzip, ~660 KiB) + backend env key | Settled for dark launch; production upload & secret await owner | Avoids DB table, bucket creds in backend, and raw game data in git or public CDN |
| D2 | No new DB table; stateless keyed-hash daily pick excluding song puzzle's answer | Settled | Matches `daily-puzzle.ts`, zero migration risk, reversible |
| D3 | Forward 4-bar window (row 1 = 2-bar core, row 2 = bars 3–4 continuation) + hold/slide-bridged gap check | Settled (verified by image inspection) | Keeps core intact when wide hint unlocks; 1,281/1,293 coverage |
| D4 | Abstract horizontal 8-lane font-free SVG → `sharp` PNG (`1200×600` core, `1200×1160` wide, light/dark) | Settled (verified by image inspection) | Readable, no SEGA art, 4 PNGs/day total, ~25–65 ms render |
| D5 | Progressive hint ladder: 0→core, 2→wide, 4→sheet type+level, 6→genre+20-BPM band | Settled | Visual-first progression, zero extra endpoints, aligns with 8-guess flow |
| D6 | Private API contract (`chartPuzzle.today`, `guess`, `image`), all gated behind default-OFF flags | Settled | Reversible, no public OpenAPI surface, dark-launch safe |
| D7 | Public launch of official chart excerpts | **Waiting for owner** | Copyright & App Review judgement call (§9) |
