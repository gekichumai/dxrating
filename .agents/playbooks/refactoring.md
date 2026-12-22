---
extends: refactoring
when: Restructuring code in gekichumai/dxrating without changing behavior.
---

# Refactoring in dxrating

- **In** "Pin the behavior contract first." Pin with tests of behavior a user or caller can observe: the e2e specs in `apps/web/e2e/`, backend integration tests on a real database, or a guard replay. A test that mocks one of this repo's own modules is never a valid pin. The `test-boundaries/no-own-module-mock` lint rejects it everywhere except the legacy test files `lint.config.mts` still exempts.
- **In** "Prove behavior is unchanged on the real artifact" For pages rendered on the server, run `apps/web/e2e/hydration-matrix.spec.ts` against a production build before and after.
