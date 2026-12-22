/**
 * The language of a page is its URL path prefix (`/ja/rating`, #595), and the router owns it: its rewrite strips the
 * prefix before matching and adds it to every href it builds, and InternalLink renders its href through the same
 * rule. A URL written by hand around them loses the language: a raw `<a href="/…">`, a `?locale=` query (the old
 * scheme, now only a 301), or a route path compared with `window.location.pathname`, which still carries `/ja/`.
 */
import type { RuleTester } from 'vite-plus/lint/plugins-dev'

type Rule = Parameters<RuleTester['run']>[1]
type Visitor = ReturnType<Extract<Rule, { create: unknown }>['create']>
type JsxOpeningNode = Parameters<NonNullable<Visitor['JSXOpeningElement']>>[0]
type MemberNode = Parameters<NonNullable<Visitor['MemberExpression']>>[0]
type AnyNode = {
  type: string
  parent?: AnyNode
  name?: unknown
  value?: unknown
  raw?: unknown
  computed?: boolean
  object?: AnyNode
  property?: AnyNode
  callee?: AnyNode
  arguments?: AnyNode[]
  expression?: AnyNode
  quasis?: { value: { raw: string; cooked?: string | null } }[]
  operator?: string
  discriminant?: AnyNode
}

const RAW_ANCHOR_MESSAGE =
  'Raw <a href="/…"> drops the language prefix (/ja/…), so a /ja/ visitor lands on another language. Use <InternalLink href=…> from @/components/global/InternalLink (it renders the prefixed href, also with target="_blank", and navigates through the router) or the router\'s <Link to=…>.'

const LOCALE_QUERY_MESSAGE =
  "The language is the URL path prefix (#595); ?locale= only triggers a 301 to it. Link with <InternalLink href=…> or the router (<Link to=…>, navigate, redirect): they add the current language's prefix."

const PATHNAME_MESSAGE =
  'window.location.pathname carries the language prefix (/ja/…), so it never equals a route path on a /ja/ page. Compare splitLocalePath(window.location.pathname).pathname (@/setup/locale), or useLocation().pathname inside React.'

const LOCALE_QUERY = /[?&]locale=/

const stringOf = (node: AnyNode | undefined): string | null => {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral') return node.quasis?.[0]?.value.cooked ?? node.quasis?.[0]?.value.raw ?? null
  if (node.type === 'JSXExpressionContainer') return stringOf(node.expression)
  return null
}

const isSitePath = (value: string | null) => value !== null && value.startsWith('/') && !value.startsWith('//')

const nameOf = (node: AnyNode | undefined) =>
  node?.type === 'Identifier' || node?.type === 'JSXIdentifier' ? (node.name as string) : null

const memberName = (node: AnyNode | undefined) =>
  node?.type === 'MemberExpression' && !node.computed ? nameOf(node.property) : null

/** `window.location`, `globalThis.location` or `document.location`: the browser's URL, prefix included */
const isBrowserLocation = (node: AnyNode | undefined) =>
  memberName(node) === 'location' && ['window', 'globalThis', 'document'].includes(nameOf(node?.object) ?? '')

const COMPARE_OPERATORS = new Set(['===', '!==', '==', '!='])
/** Methods called on the path that compare it with a route path */
const COMPARING_METHODS = new Set(['startsWith', 'endsWith', 'includes', 'indexOf', 'match'])
/** Methods that take the path as an argument and compare it (a Set's has, an array's includes, a RegExp's test) */
const COMPARING_LOOKUPS = new Set(['has', 'includes', 'indexOf', 'test', 'exec', 'startsWith', 'endsWith'])

const WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'])

/** Whether the path is compared where it is read (not when it is first passed through splitLocalePath) */
const isCompared = (node: AnyNode) => {
  let current = node
  while (current.parent && WRAPPERS.has(current.parent.type)) current = current.parent
  const parent = current.parent
  if (!parent) return false
  if (parent.type === 'BinaryExpression') return COMPARE_OPERATORS.has(parent.operator ?? '')
  if (parent.type === 'SwitchStatement') return parent.discriminant === current
  if (parent.type === 'MemberExpression' && parent.object === current) {
    return COMPARING_METHODS.has(memberName(parent) ?? '') && parent.parent?.type === 'CallExpression'
  }
  if (parent.type === 'CallExpression' && parent.arguments?.includes(current)) {
    return COMPARING_LOOKUPS.has(memberName(parent.callee) ?? '')
  }
  return false
}

export const internalHref: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Internal URLs go through InternalLink or the router, which own the language prefix' },
    schema: [],
  },
  create(context) {
    const reportLocaleQuery = (node: AnyNode, text: string) => {
      if (LOCALE_QUERY.test(text)) context.report({ node: node as never, message: LOCALE_QUERY_MESSAGE })
    }
    return {
      JSXOpeningElement(node: JsxOpeningNode) {
        if (nameOf(node.name as AnyNode) !== 'a') return
        for (const attribute of node.attributes as AnyNode[]) {
          if (attribute.type !== 'JSXAttribute' || nameOf(attribute.name as AnyNode) !== 'href') continue
          if (isSitePath(stringOf(attribute.value as AnyNode))) {
            context.report({ node: attribute as never, message: RAW_ANCHOR_MESSAGE })
          }
        }
      },
      Literal(node) {
        const literal = node as AnyNode
        if (typeof literal.value === 'string') reportLocaleQuery(literal, literal.value)
      },
      TemplateLiteral(node) {
        const template = node as AnyNode
        reportLocaleQuery(template, (template.quasis ?? []).map((quasi) => quasi.value.raw).join('${}'))
      },
      MemberExpression(node: MemberNode) {
        const member = node as AnyNode
        if (memberName(member) !== 'pathname' || !isBrowserLocation(member.object)) return
        if (isCompared(member)) context.report({ node, message: PATHNAME_MESSAGE })
      },
    }
  },
}