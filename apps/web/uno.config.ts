// uno.config.ts
import { handler } from '@unocss/preset-mini/utils'
import presetTypography from '@unocss/preset-typography'
import presetWind from '@unocss/preset-wind'
import { defineConfig, presetUno } from 'unocss'
import presetAnimations from 'unocss-preset-animations'
import { adaptivePaletteCss, adaptiveThemeColors } from './src/styles/adaptive-palette'

// Surface uses of white and black (`bg-white/90`, `border-black/8`, `text-black/60`, …) follow the theme: white becomes
// the dark surface colour and black becomes light ink under html[data-theme="dark"] (tokens.css: --surface-rgb,
// --ink-rgb). `text-white` and the other white/black text on coloured fills are left alone.
const SURFACE_WHITE = /(?:^|[.:!\\-])(?:bg|border|divide|outline|ring|from|via|to)-white(?![\w-])/
const SURFACE_BLACK = /(?:^|[.:!\\-])(?:bg|border|divide|outline|ring|from|via|to|text)-black(?![\w-])/

export default defineConfig({
  rules: [
    ['font-rounded', { 'font-family': 'Torus' }],
    // Numbers below 20px: tabular Nunito digits in front of the locale stack. Big headline numbers use `display-num`
    // (the brand font). See "Numbers" in src/styles/tokens.css
    ['num', { 'font-family': 'var(--font-numeric)', 'font-variant-numeric': 'tabular-nums' }],
    ['display-num', { 'font-family': 'var(--font-sans)', 'font-variant-numeric': 'normal' }],
    [
      'p-safe',
      {
        padding:
          'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
      },
    ],
    ['pt-safe', { 'padding-top': 'env(safe-area-inset-top)' }],
    ['pb-safe', { 'padding-bottom': 'env(safe-area-inset-bottom)' }],
    ['pl-safe', { 'padding-left': 'env(safe-area-inset-left)' }],
    ['pr-safe', { 'padding-right': 'env(safe-area-inset-right)' }],
    ['pb-global', { 'padding-bottom': 'calc(env(safe-area-inset-bottom) + 5rem)' }],
    [
      /^bg-gradient-(?:repeating-)?linear-(.+)$/,
      ([, s]) => ({
        'background-image': `linear-gradient${handler.bracket(s)}`,
      }),
    ],
    // Turns off the scroll-fade-x edge fade (index.css) at a breakpoint where the row no longer scrolls
    ['scroll-fade-x-none', { '--scroll-fade-x-mask': 'none' }],
    [
      'touch-callout-none',
      {
        '-webkit-touch-callout': 'none',
      },
    ],
  ],
  theme: {
    // Semantic colours from src/styles/tokens.css: `text-fg-2`, `text-accent-strong`, `bg-accent-subtle`, …
    colors: {
      // zinc, slate, gray, neutral, stone and the chromatic scales resolve to variables that mirror in dark mode
      ...adaptiveThemeColors(),
      surface: 'rgb(var(--surface-rgb) / %alpha)',
      ink: 'rgb(var(--ink-rgb) / %alpha)',
      accent: {
        DEFAULT: 'var(--accent)',
        strong: 'var(--accent-strong)',
        subtle: 'var(--accent-subtle)',
      },
      'on-accent': 'var(--on-accent)',
      fg: {
        1: 'var(--fg-1)',
        2: 'var(--fg-2)',
      },
      danger: 'var(--danger)',
      status: {
        positive: 'var(--status-positive)',
        warning: 'var(--status-warning)',
      },
      // The DX and STD chart-type labels (tokens.css): `bg-chart-std text-chart-std-ink`, `text-chart-std-text`, …
      chart: {
        std: {
          DEFAULT: 'var(--chart-type-std)',
          ink: 'var(--chart-type-std-ink)',
          text: 'var(--chart-type-std-text)',
        },
        dx: {
          plate: 'var(--chart-type-dx-plate)',
          outline: 'var(--chart-type-dx-outline)',
        },
      },
    },
    fontFamily: {
      mono: '"IBM Plex Mono", "JetBrains Mono", Menlo, Consolas, Courier, monospace',
    },
    breakpoints: {
      '3xs': '320px', // Very small phones
      '2xs': '375px', // Small phones
      xs: '480px', // Large phones
      sm: '640px', // Small tablets
      md: '768px', // Tablets
      lg: '1024px', // Small laptops
      xl: '1280px', // Laptops
      '2xl': '1536px', // Large screens
      '3xl': '1920px', // Very large screens
    },
  },
  variants: [
    // `hover:` only applies on devices that can hover: on touch, :hover stays on whatever was tapped last
    {
      name: 'hover-capable',
      order: -1,
      match: (matcher) =>
        matcher.startsWith('hover:')
          ? { matcher: matcher.slice('hover:'.length), selector: (s) => `${s}:hover`, parent: '@media (hover: hover)' }
          : undefined,
    },
  ],
  preflights: [{ getCSS: () => adaptivePaletteCss() }],
  postprocess: (util) => {
    const white = SURFACE_WHITE.test(util.selector)
    const black = SURFACE_BLACK.test(util.selector)
    if (!white && !black) return
    util.entries = util.entries.map(([prop, value]) => [
      prop,
      typeof value === 'string'
        ? value
            .replace(white ? /rgb\(255 255 255(?= |\))/g : /$^/, 'rgb(var(--surface-rgb)')
            .replace(black ? /rgb\(0 0 0(?= |\))/g : /$^/, 'rgb(var(--ink-rgb)')
        : value,
    ])
  },
  shortcuts: {
    // The one page width: the header (page-gutter), flex-container pages such as /rating and /plates, and the /me
    // frame all use it, so their content edges line up with the header at every width. Change it here, never per page
    'page-max-width': 'max-w-7xl',
    'flex-container':
      'flex flex-col items-center justify-center py-4 gap-4 page-max-width mx-auto pl-[calc(env(safe-area-inset-left)+1rem)] pr-[calc(env(safe-area-inset-right)+1rem)]',
    // Tinted-glass surfaces: the material is defined on these class names in src/styles/tokens.css (shortcuts cannot
    // expand stylesheet classes), the shortcuts add the radius. Never a flat solid fill. glass-bar (header) is CSS only.
    // glass: page panels and cards. glass-thin: lighter, for controls floating on the background (tab bar).
    // glass-inset: nested inside another glass surface (no second blur). glass-overlay: dialogs, menus, popovers.
    glass: 'rounded-[var(--radius-lg)]',
    'glass-thin': 'rounded-[var(--radius-lg)]',
    'glass-inset': 'rounded-[var(--radius-md)]',
    'glass-overlay': 'rounded-[var(--radius-xl)]',
    // Kept as aliases for existing call sites
    'material-surface': 'rounded-[var(--radius-lg)]',
    'material-surface-thin': 'rounded-[var(--radius-lg)]',
    // An inline link that reads as a link: accent text that passes 4.5:1 on glass, underlined
    link: 'text-accent-strong underline decoration-1 underline-offset-2 hover:decoration-2',
    // A fact that leads somewhere (a song's artist, genre or version): it keeps the fact's own ink, with a faint
    // underline that turns accent on hover, so a table of facts still reads as a table and not as a list of links
    'fact-link':
      'text-inherit underline decoration-1 underline-offset-3 decoration-[color-mix(in_oklab,currentColor_35%,transparent)] transition-[color,text-decoration-color] duration-150 hover:text-accent-strong hover:decoration-current',
    // Secondary text: never zinc-400/500 or opacity, which fail contrast on glass
    'text-secondary': 'text-fg-2',
    // Page frame: one gutter (with the safe-area insets) and one header treatment for every content page
    'page-gutter':
      'w-full page-max-width mx-auto pl-[calc(env(safe-area-inset-left)+1rem)] pr-[calc(env(safe-area-inset-right)+1rem)]',
    // Heading tiers. Each tier steps down in size and in weight or ink, never up, on every page (Torus has 400 and
    // 600 only, so ink carries the step where weight cannot):
    //   T1 page-title       24/30px  600  fg-1        one per page
    //   T2 section-title    18px     600  fg-1 → 80%  sections of a page or panel
    //   T3 item-title       16px     400  fg-1        a named thing inside a section: a chart, a card, a group
    // Spacing between tiers is the rhythm in tokens.css: `page-stack` (36px) and `section-stack` (12px)
    'page-title': 'text-2xl sm:text-3xl font-semibold leading-tight tracking-[-0.01em] text-fg-1 text-balance',
    'page-description': 'text-sm sm:text-base leading-normal text-fg-2 text-pretty max-w-[65ch]',
    'page-header': 'flex flex-col gap-2',
    'page-stack': 'w-full flex flex-col gap-[var(--rhythm-3)]',
    'section-stack': 'w-full flex flex-col gap-[var(--rhythm-1)]',
    'section-title': 'text-lg font-semibold leading-snug text-[color-mix(in_oklab,var(--fg-1)_80%,var(--fg-2))]',
    'item-title': 'text-base font-normal leading-snug text-fg-1',
    'chunks-horizontal-2': 'flex flex-col md:flex-row items-center justify-center gap-2 w-full',
    // A control drawn smaller than 44px still takes a 44px tap: an invisible pseudo-element, centred on it, extends the
    // hit area without changing the layout. Keep 44px clear around it so neighbours do not overlap
    'touch-hit':
      "relative after:absolute after:left-1/2 after:top-1/2 after:h-full after:min-h-11 after:w-full after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']",
  },
  presets: [
    presetWind({
      important: 'body',
      // The theme is an attribute on <html> set before first paint (src/setup/theme-script.ts), not a .dark class
      dark: { dark: 'html[data-theme="dark"]', light: 'html[data-theme="light"]' },
    }),
    presetUno(),
    presetAnimations(),
    presetTypography(),
  ],
  content: {
    pipeline: {
      include: [
        // the default
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        // include js/ts files
        '(components|src)/**/*.{js,ts}',
      ],
    },
  },
})