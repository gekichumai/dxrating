---
extends: hillclimb
when: Improving one measured number in gekichumai/dxrating step by step, such as search recall or a page's web vitals.
---

# Hillclimb in dxrating

- **In** "Build the measurement harness, prove its sensitivity, then freeze it" Search recall already has a frozen harness: `pnpm --filter @gekichumai/dxrating-web search:eval` runs the eval set through the production search. It fails when any bucket's R@1, R@5, R@10 or MRR drops below `apps/web/src/search-eval/baseline.json` (see `scripts/search-eval/README.md`). Freeze `eval-set.json` and `evaluate.ts` for the run, and make the per-bucket floor part of the regression gate. For a web performance metric, use the lab from gekichumai/meta#93 (the production Worker under `wrangler dev`, Lighthouse mobile, median of three), never the Vite dev server that `verify.sh up` starts.
- **In** "Run **Opening a PR** with the accepted commits stacked in the order they landed." For search recall, run `search:eval:update` once, on the last accepted commit, and put the before/after table per bucket in the PR. The README allows a new baseline only with that table.
