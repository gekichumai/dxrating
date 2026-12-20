# Daily "guess the chart" puzzle

Status: **work in progress** (gekichumai/meta#144). "Measured" was run on the real corpus on 2026-12-20. "Proposed" has not been reviewed by anyone or built.

## Measured

- `chart-export` in `dxdata-assembly-line` already parses every chart file. It wrote 6,785 charts in about 4 seconds with no parse failure.
- Of the 1,304 songs the song puzzle can pick, 10 have a hardest MASTER chart that is not on all of the Japanese, international and Chinese servers, and 1 has no chart file. That leaves 1,293.
- With the checks below, 1,282 of those 1,293 songs have at least one accepted excerpt, and 1,255 have three. 49,895 of 115,055 windows pass.
- A kept two-bar excerpt has a median of 24 objects over 2.8 seconds. Its four-bar version has a median of 43 objects, 5.7 seconds and 6% of the chart.
- The prototype renderer (SVG rasterized by `sharp`, which the backend already has) took 17 to 40 ms per image, at 10 to 27 KB. **Nobody has looked at the rendered images yet**, so readability is unchecked.
- The iOS app has no daily puzzle. dxrating-ios#282 is the App Store rating prompt.

## Proposed

**Source.** An operator script on the Mac reads the `chart-export` output and writes a pool with up to three excerpts per song, never a full chart. The CDN bucket is public, so the pool is encrypted there and the backend holds the key in an environment variable. This needs no database table and no bucket credentials. Setting the variable in production is an owner step.

**Answer.** The song puzzle's keyed-hash pick with a separate key label, over songs that are in the pool, leaving out the same day's song puzzle answer. The same hash picks one of the song's excerpts.

**Excerpt checks** (thresholds in `scripts/chart-puzzle-prototype/select.mjs`). A two-bar core with one bar of context on each side is rejected when:

- it starts in the first 10% of the chart or ends in the last 5%;
- it has fewer than 12 objects, or fewer than 4 in either bar;
- it has a gap longer than half a bar, or a context bar with fewer than 2 objects;
- its density is under 2.5 objects per second, or under 0.9 times the chart's average;
- it has only one kind of note, or fewer than 4 places;
- the tempo changes by more than 5%, or the core lasts under 1.5 or over 7 seconds;
- the four bars hold more than 10% of the chart;
- the same two bars appear in another song.

Accepted windows are ranked by density (45%), how rare their one-beat shapes are (35%) and variety (20%).

**Rendering.** PNG only, so no note data reaches a client. Time runs left to right in bars, with one row per button, in our own shapes and colours: no ring, game art or audio. Light and dark. The axis shows bars, not seconds, so the image does not state the BPM.

**Play.** Guess the song, with the song puzzle's eight guesses and five clues. Wrong guesses unlock the four-bar image, then text hints (level, genre, BPM band).

**API.** Routes in the private API space, with no answer in a URL, header or image metadata. The song puzzle trusts the attempt number the client sends, and this one would do the same.

## Not settled

- Whether the images read well, and whether players can recognise a song from them.
- Hint order, image sizes on web and iOS, caching, analytics events, and the accept/reject test corpus.
- The case for and against showing excerpts of official charts. Public launch is the owner's decision.

## Decisions

None is confirmed by the owner. The reasons for the proposals are given beside them above.
