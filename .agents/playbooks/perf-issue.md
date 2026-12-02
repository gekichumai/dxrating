---
extends: perf-issue
when: Investigating or fixing a performance problem in gekichumai/dxrating.
---

# Perf issue in dxrating

- **In** "Capture a baseline trace via the matching driver skill." Measure a production build (`pnpm --filter @gekichumai/dxrating-web build`, then `pnpm --filter @gekichumai/dxrating-web preview`), never the Vite dev server. For field numbers, read Sentry's performance data and web vitals for the production release (see gekichumai/meta#93). Production stays read-only.
