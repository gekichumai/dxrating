/**
 * A WebAuthn request that a component starts must be aborted when the component goes away, not only ignored. Ignored,
 * it stays pending in the browser, and on the next form submission Chrome (or a password manager) raised it as the
 * full "Use a saved passkey" dialog over the page's own result (gekichumai/dxrating#690). Passkey autofill has one
 * owner, useConditionalPasskey, which cancels the request on unmount; a direct `navigator.credentials` call must pass
 * a signal.
 */
import type { RuleTester } from 'vite-plus/lint/plugins-dev'

type Rule = Parameters<RuleTester['run']>[1]
type Visitor = ReturnType<Extract<Rule, { create: unknown }>['create']>
type CallNode = Parameters<NonNullable<Visitor['CallExpression']>>[0]
type AnyNode = {
  type: string
  name?: unknown
  value?: unknown
  computed?: boolean
  object?: AnyNode
  property?: AnyNode
  key?: AnyNode
  properties?: AnyNode[]
}

const HOOK = 'useConditionalPasskey from @/hooks/useConditionalPasskey'

const autofillMessage = `Start passkey autofill with ${HOOK}: it cancels the request on unmount. A request that is only ignored stays pending in the browser and later surfaces as a full passkey dialog (gekichumai/dxrating#690).`

const credentialsMessage = (method: string) =>
  `navigator.credentials.${method}() without a signal stays pending after the component unmounts: pass { signal } from an AbortController that the effect's cleanup aborts (ignoring the result is not enough), or for passkey autofill use ${HOOK}.`

const nameOf = (node: AnyNode | undefined) =>
  node?.type === 'Identifier' ? node.name : node?.type === 'Literal' ? node.value : undefined

/** Whether an options object literal names `key`; a spread may carry it when `spreadMayHave` */
const hasProperty = (node: AnyNode | undefined, key: string, spreadMayHave: boolean) =>
  node?.type === 'ObjectExpression' &&
  (node.properties ?? []).some((property) =>
    property.type === 'SpreadElement' ? spreadMayHave : !property.computed && nameOf(property.key) === key,
  )

/** `navigator.credentials`, also behind `window.` or `globalThis.` */
const isCredentialsContainer = (node: AnyNode | undefined) => {
  if (node?.type !== 'MemberExpression' || node.computed || nameOf(node.property) !== 'credentials') return false
  const owner = node.object
  if (owner?.type === 'Identifier') return owner.name === 'navigator'
  return owner?.type === 'MemberExpression' && !owner.computed && nameOf(owner.property) === 'navigator'
}

export const webauthnRequestOwner: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'A WebAuthn request is aborted on unmount, not only ignored' },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node: CallNode) {
        const callee = node.callee as AnyNode
        if (callee.type !== 'MemberExpression' || callee.computed) return
        const method = nameOf(callee.property)
        const options = node.arguments[0] as AnyNode | undefined
        if (method === 'passkey' && hasProperty(options, 'autoFill', false)) {
          context.report({ node, message: autofillMessage })
        } else if ((method === 'get' || method === 'create') && isCredentialsContainer(callee.object)) {
          if (!hasProperty(options, 'signal', true)) context.report({ node, message: credentialsMessage(method) })
        }
      },
    }
  },
}