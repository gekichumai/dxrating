# Design guide

How DXRating should look and feel, and where each decision lives in the code. Exact values are in the source files
named below; when this guide and the code disagree, the code is right and this guide needs an edit.

The owner's binding rules (corner radii, solid backgrounds, evidence in PRs) are in
[AGENTS.md](../AGENTS.md), under Collaboration Rules.

## Who it is for

maimai DX players at every level, in every region the game serves, reading in 11 languages. Many are on a phone, often
at an arcade between two songs, with one hand free. They come to:

- find a song or chart, and its level and constant, in seconds;
- see what their rating is made of, and what would raise it;
- track scores and progress across versions;
- read and add community tags, comments and aliases.

Sessions are short, so the answer comes first on the page.

## Character

**Playful, polished, inclusive.** The energy comes from the game's version art, logos and colours. The interface stays
calm around them.

1. **The game comes first.** Version art, jackets and chart colours are the strongest things on a page. Controls are
   plainer than they are.
2. **Energy through restraint.** Save bold colour and motion for a few moments, such as a version change or a new rating.
3. **Phone first.** Design at 320px, then use the extra width. A wide screen shows more, not bigger.
4. **Dense where players compare, open where they decide.** Tables of charts and scores may be tight. Dialogs, imports
   and sign-in show one decision at a time.
5. **Accessible by default.** Contrast, focus, touch size and reduced motion are part of the first version.
6. **Every language gets a working layout.** Text that fits only in English does not fit.

**Avoid:** generic gaming templates, purple-gradient startup pages, mobile-game pressure (badge counts, popups,
counters), and decoration that competes with jackets or version art.

## Colour and theme

- **The selected game version sets the accent.** `apps/web/src/theme.ts` holds each version's background, logo and
  accents. Never hard-code a version colour in a component.
- **`--accent` is decoration only**: tints, backgrounds, the browser's theme colour. Text and links on glass
  use `text-accent-strong`. A filled control uses `bg-accent-strong text-on-accent`, never white text: in dark mode the
  strong accent is light and its text is dark.
- **Light and dark are equals**, and the default follows the system. Use the semantic colours (`text-fg-1`,
  `text-fg-2`, `text-accent-strong`, `bg-accent-subtle`) so both themes work. Dark values are in
  `apps/web/src/styles/dark.css`.
- **Game colours keep their game meaning.** Difficulty, DX and STD colours identify charts. Do not reuse them for
  status or emphasis.
- Never let colour alone carry a state. Add text, an icon or a shape.

## Surfaces

Surfaces are translucent glass, tinted by the version accent, over the version background. Never use a large flat solid
fill. `apps/web/src/styles/tokens.css` defines the material; `apps/web/uno.config.ts` exposes it:

| Shortcut | Use |
| --- | --- |
| `glass` | Page panels and cards |
| `glass-thin` | Controls that float on the background, such as the tab bar |
| `glass-inset` | A surface inside another glass surface |
| `glass-overlay` | Dialogs, menus and popovers |

MUI surfaces are themed onto the same tokens in
`apps/web/src/components/layout/VersionCustomizedThemeProvider.tsx`, so a plain MUI dialog or menu already matches.

Radii come from the `--radius-*` scale, 4px to 16px. Pick the token for the kind of element, and keep nested corners
concentric. Fully round is only for avatars and controls that are really round.

## Type and numbers

- **Torus** is the brand face, in weights 400 and 600 only. Do not ask for 500 or 700.
- Each language has its own font stack in `tokens.css`. Vietnamese does not use Torus, which lacks its letters. Mark
  Japanese song titles `lang="ja"` so they get Japanese glyphs on a Chinese page.
- Use the heading tiers `page-title`, `section-title` and `item-title`. Each steps down in size, weight or ink.
- Use `num` for numbers below 20px, so that columns line up. Use `display-num` for headline numbers.

## Layout

- Pages share one width and gutter: `page-gutter` or `flex-container`. Never set a page width per page.
- Two gaps set the vertical rhythm: `page-stack` between sections and `section-stack` inside them. Avoid values in
  between.
- Group with space first, then a surface, then a line.
- No horizontal overflow from 320px to 1024px. `apps/web/e2e/layout-overflow.spec.ts` checks this.
- Keep content clear of notches and the home indicator with the safe-area utilities (`pt-safe`, `pb-safe` and the rest).

## Motion

- Motion explains a change: where something came from, or what a tap did. It does not loop for attention.
- Keep feedback short, with `--duration-fast` and `--ease-out`. Animate opacity and transforms, not layout.
- Reduced motion replaces slides and scales with fades or nothing. This applies to CSS, Motion and view transitions
  alike.

## Accessibility

The target is WCAG AA.

- Text reaches 4.5:1 on glass over every version background, in both themes. Use `text-fg-2` for secondary text, never
  lower opacity.
- Everything works by keyboard and shows the shared focus ring from `tokens.css`.
- Touch targets are at least 44px. `touch-hit` extends a control that is drawn smaller. Keep 44px clear around it, because
  it does not change the layout and neighbouring targets can overlap.
- Respect the system settings for reduced transparency, more contrast and forced colours. The glass tokens already do.

## Language

- All visible text goes through messages, in every locale (AGENTS.md, Adding UI Text).
- Leave room for the text to grow and to wrap. Check a long language, a CJK language, and Thai or Burmese, whose
  stacked marks need taller lines.
- Do not put text in images, and do not rely on an icon alone where its meaning is not universal.

## Before you call it done

Look at the real page, in light and dark, at 320px and on a desktop width, in English and at least one other language,
with the keyboard, and with reduced motion on. The project `verify` skill in `.claude/skills/verify/` drives the app for
this.
