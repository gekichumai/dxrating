import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import plugin from '../index.ts'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'tsx' } } })
const rawAnchor = { message: /^Raw <a href="\/…"> drops the language prefix .* Use <InternalLink href=…>/ }
const localeQuery = { message: /^The language is the URL path prefix \(#595\); \?locale= only triggers a 301/ }
const rawPathname = { message: /^window\.location\.pathname carries the language prefix .* splitLocalePath/ }

tester.run('internal-href', plugin.rules['internal-href'], {
  valid: [
    '<InternalLink href="/terms-of-service" target="_blank">Terms</InternalLink>',
    '<Link to="/rating">Rating</Link>',
    '<a href="https://github.com/gekichumai/dxrating">GitHub</a>',
    '<a href="//cdn.example.org/x.png">x</a>',
    '<a href="#songs">Songs</a>',
    '<a href={url}>x</a>',
    '<a href={`${origin}/x`}>x</a>',
    "const label = 'Language: ja'",
    // Keeping the prefix is right when the URL is written back (reset-password.tsx, LxnsOauthCallback.tsx)
    "window.history.replaceState(window.history.state, '', window.location.pathname)",
    'const url = `${window.location.pathname}${window.location.hash}`',
    'if (PAGES.has(splitLocalePath(window.location.pathname).pathname)) {}',
    "if (splitLocalePath(window.location.pathname).pathname === '/rating') {}",
    "if (location.pathname === '/rating') {}",
  ],
  invalid: [
    {
      code: '<a href="/terms-of-service" target="_blank" rel="noopener noreferrer">Terms</a>',
      errors: [rawAnchor],
    },
    { code: '<a href={"/rating"}>Rating</a>', errors: [rawAnchor] },
    { code: '<a href={`/songs/${id}`}>Song</a>', errors: [rawAnchor] },
    {
      code: '<a href={`/privacy-policy?locale=${encodeURIComponent(locale)}#privacy-cloud`}>Privacy</a>',
      errors: [rawAnchor, localeQuery],
    },
    { code: 'navigate({ href: `${path}?locale=${locale}` })', errors: [localeQuery] },
    { code: "const next = base + '&locale=ja'", errors: [localeQuery] },
    { code: "if (window.location.pathname === '/io/import/lxns/oauth_callback') {}", errors: [rawPathname] },
    { code: "if ('/rating' !== window.location.pathname) {}", errors: [rawPathname] },
    { code: "if (window.location.pathname.startsWith('/account')) {}", errors: [rawPathname] },
    { code: 'if (PAGES.has(window.location.pathname)) {}', errors: [rawPathname] },
    { code: 'if (/^\\/songs\\//.test(globalThis.location.pathname)) {}', errors: [rawPathname] },
    { code: 'switch (window.location.pathname) { default: }', errors: [rawPathname] },
  ],
})