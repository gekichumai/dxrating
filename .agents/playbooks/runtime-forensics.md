---
extends: runtime-forensics
when: Diagnosing a live gekichumai/dxrating process, such as a spinning page, a leak or a hydration glitch.
---

# Runtime forensics in dxrating

- **In** "Capture the live signal on the matching surface via the driver skill" The project `verify` skill's `verify.sh up` runs the Vite dev server. For a symptom that only shows in a production build, such as a hydration error (React #418), a slow page or a crash in the minified bundle, capture it on `pnpm --filter @gekichumai/dxrating-web build` plus `pnpm --filter @gekichumai/dxrating-web preview`. Use the gekichumai/meta#93 lab for a perf signal. Production is read-only: never attach to, instrument or hotfix dxrating.net or the production backend. Read the production signal from the Sentry issue and its release, then capture the signal and prove the mechanism on a local instance.
