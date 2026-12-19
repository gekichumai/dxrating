---
extends: opening-a-pr
when: Opening any pull request in gekichumai/dxrating.
---

# Opening a PR in dxrating

The rules are AGENTS.md › Collaboration Rules. These changes add this repo's mechanics to pstack's Opening a PR playbook.

- **After** "Work from a git worktree off trunk, and keep unrelated work out of it." Find the workstream's issue in gekichumai/meta, or create one, and link it from the PR body.
- **In** "Body: a one-minute briefing under 40 lines" Give each Sentry issue the PR fixes a `Fixes <SHORT-ID>` line of its own. Write the body to a file and run `pnpm pr:check-body <file> --title "<title>"` before `gh pr create` or `gh pr edit` sends it: Sentry acts on the body as soon as the PR opens. A PR that changes anything a user sees embeds the BEFORE | AFTER table that AGENTS.md › Visuals in PRs describes, in `## Verification`. Capture the shots with the project `verify` skill (`.claude/skills/verify/`). When the PR changes an agent doc, a playbook or a skill, each claim it adds about how a tool, image, lint config or cache behaves names, in the body, the command or file line that showed it.
- **After** "Stack follow-ups by base branch." Stack them as AGENTS.md › Merging describes.
