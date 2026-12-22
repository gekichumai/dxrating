/**
 * Cleanup for an interruption belongs in a finalizer registered where the resource is taken, never in a branch that
 * tests the exit for interruption. Once a fiber is interrupted, the code after `yield* Effect.exit(work)` does not run,
 * so such a branch never fails the job or gives the claim back when it matters: a shutdown left NET import jobs
 * `running` this way (gekichumai/dxrating#437).
 */
import type { RuleTester } from 'vite-plus/lint/plugins-dev'

type Rule = Parameters<RuleTester['run']>[1]
type Visitor = ReturnType<Extract<Rule, { create: unknown }>['create']>
type IfNode = Parameters<NonNullable<Visitor['IfStatement']>>[0]
type AnyNode = { type: string; [key: string]: unknown }

const message =
  'Interruption skips this branch: once the fiber is interrupted, code after `yield* Effect.exit(…)` does not run. Release in a finalizer registered where the resource is taken: Effect.acquireRelease or Effect.acquireUseRelease, whose release gets the exit (as acquireServerImport in apps/backend/src/services/cloud-save/server-imports.ts does). Only a re-raise (`return yield* Effect.failCause(…)` or `Effect.interrupt`) may follow the check.'

const INTERRUPT_CHECKS = new Set(['hasInterrupts', 'hasInterruptsOnly', 'isInterrupted', 'isInterruptedOnly'])

const isNode = (value: unknown): value is AnyNode =>
  typeof value === 'object' && value !== null && typeof (value as AnyNode).type === 'string'

const children = (node: AnyNode): AnyNode[] =>
  Object.entries(node).flatMap(([key, value]) =>
    key === 'parent' ? [] : Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [],
  )

/** Searches a subtree, not descending into nested functions */
const some = (node: AnyNode, predicate: (node: AnyNode) => boolean): boolean =>
  predicate(node) || (!/Function/.test(node.type) && children(node).some((child) => some(child, predicate)))

const memberName = (node: unknown) => {
  if (!isNode(node) || node.type !== 'MemberExpression' || node.computed) return undefined
  const object = node.object as AnyNode
  const property = node.property as AnyNode
  return object.type === 'Identifier' && property.type === 'Identifier'
    ? `${object.name as string}.${property.name as string}`
    : undefined
}

const isInterruptCheck = (node: AnyNode) => {
  if (node.type !== 'CallExpression') return false
  const name = memberName(node.callee)
  if (!name) return false
  const [namespace, method] = name.split('.')
  return (namespace === 'Cause' || namespace === 'Exit') && INTERRUPT_CHECKS.has(method!)
}

/** `yield* Effect.failCause(…)` or `yield* Effect.interrupt`: re-raising the interruption is not cleanup */
const isReraise = (node: AnyNode) =>
  node.type === 'YieldExpression' &&
  isNode(node.argument) &&
  ((node.argument.type === 'CallExpression' && memberName(node.argument.callee) === 'Effect.failCause') ||
    memberName(node.argument) === 'Effect.interrupt')

/**
 * Which branches of an `if` with `test` run on an interruption: the consequent where a check holds as written, the
 * alternate where it sits under `!` (`if (!Cause.hasInterruptsOnly(…))` runs its consequent only without one)
 */
const interruptedBranches = (test: AnyNode) => {
  const found = { consequent: false, alternate: false }
  const visit = (node: AnyNode, negated: boolean) => {
    if (isInterruptCheck(node)) found[negated ? 'alternate' : 'consequent'] = true
    if (/Function/.test(node.type)) return
    const flips = node.type === 'UnaryExpression' && node.operator === '!'
    for (const child of children(node)) visit(child, flips ? !negated : negated)
  }
  visit(test, false)
  return found
}

const insideGenerator = (node: AnyNode) => {
  for (let current = node.parent as AnyNode | undefined; current; current = current.parent as AnyNode | undefined) {
    if (/Function/.test(current.type)) return current.generator === true
  }
  return false
}

export const cleanupInFinalizer: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Interruption cleanup runs in a finalizer, not after an interruption check' },
    schema: [],
  },
  create(context) {
    return {
      IfStatement(node: IfNode) {
        const statement = node as unknown as AnyNode
        const branches = interruptedBranches(statement.test as AnyNode)
        if (!branches.consequent && !branches.alternate) return
        if (!insideGenerator(statement)) return
        const cleanupIn = (branch: unknown) =>
          isNode(branch) && some(branch, (child) => child.type === 'YieldExpression' && !isReraise(child))
        if (
          (branches.consequent && cleanupIn(statement.consequent)) ||
          (branches.alternate && cleanupIn(statement.alternate))
        ) {
          context.report({ node, message })
        }
      },
    }
  },
}