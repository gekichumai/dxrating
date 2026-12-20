# Chart puzzle prototype (gekichumai/meta#144)

Throwaway scripts behind the measurements in `docs/design/chart-puzzle.md`. Their input and output are game data: keep both outside the repository.

1. In `dxdata-assembly-line`, run `chart-export` with `--filter all` into `<work>/export` (see its `docs/chart-export.md`).
2. Copy `packages/dxdata/dxdata.json` to `<work>/dxdata.json` and create `<work>/proto`.
3. `node select.mjs <work>` prints the counts and writes `<work>/proto/results.json`.
4. `node render.mjs <work> <dxrating checkout> 011663_03` writes PNGs to `<work>/proto/img`.
