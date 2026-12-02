---
extends: perf-issue
when: Investigating or fixing a performance problem in gekichumai/dxrating.
---

# Perf issue in dxrating

- **In** "Capture a baseline trace via the matching driver skill." Measure a production build, never the Vite dev server that `verify.sh up` starts. Use the lab from gekichumai/meta#93: the production Worker served with `wrangler dev`, Lighthouse mobile, median of three runs. Drive that build with `agent-browser` or Playwright. For field numbers, read Sentry's web vitals for the production release. Production stays read-only.
