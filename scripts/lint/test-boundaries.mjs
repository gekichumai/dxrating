const MOCKERS = new Set(['mock', 'doMock'])
const VITEST = new Set(['vi', 'vitest'])
const OWN_MODULE = /^(\.{1,2}\/|\/|@\/|@gekichumai\/)/

const staticString = (node) => {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

const mockerName = (callee) => {
  if (callee?.type !== 'MemberExpression' || callee.object?.type !== 'Identifier' || !VITEST.has(callee.object.name)) {
    return undefined
  }
  const name = callee.computed ? staticString(callee.property) : callee.property?.name
  return MOCKERS.has(name) ? `${callee.object.name}.${name}` : undefined
}

const noOwnModuleMock = {
  meta: {
    type: 'problem',
    docs: { description: 'A test may fake an external boundary, never a module of this repo.' },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const mocker = mockerName(node.callee)
        if (!mocker) return
        const argument = node.arguments[0]
        const specifier = staticString(argument?.type === 'ImportExpression' ? argument.source : argument)
        if (specifier === undefined || !OWN_MODULE.test(specifier)) return
        context.report({
          node: argument,
          message: `${mocker}('${specifier}') replaces our own module, so the test pins how the code is built, not what it does. Run the real module (a real router, providers and child components on the web; setupTestServer and Postgres on the backend) and fake only an external boundary: the network, a third-party SDK or a browser API.`,
        })
      },
    }
  },
}

// External boundaries that every test fakes the same way. Each has one shared double, put in place for every test file by
// a setup file; a test that declares its own copy drifts from it (gekichumai/dxrating#693: an inline Turnstile double
// passed its check in an effect, so a busy machine clicked before it had passed).
const SHARED_DOUBLES = {
  '@marsidev/react-turnstile': {
    owner: 'apps/web/src/test-utils/setup-turnstile.ts',
    use: 'Every web test already renders the shared double from apps/web/src/test-utils/turnstile.tsx, which passes its check as it mounts. For a widget that has not passed yet, call holdTurnstileCheck() and then passTurnstileCheck(token) from @/test-utils/turnstile.',
  },
}

const sharedTestDouble = {
  meta: {
    type: 'problem',
    docs: { description: 'An external boundary with a shared test double is faked only by that double.' },
    schema: [],
  },
  create(context) {
    const filename = context.filename.replaceAll('\\', '/')
    return {
      CallExpression(node) {
        const mocker = mockerName(node.callee)
        if (!mocker) return
        const argument = node.arguments[0]
        const specifier = staticString(argument?.type === 'ImportExpression' ? argument.source : argument)
        const shared =
          specifier !== undefined && Object.hasOwn(SHARED_DOUBLES, specifier) ? SHARED_DOUBLES[specifier] : undefined
        if (!shared || filename.endsWith(shared.owner)) return
        context.report({
          node: argument,
          message: `${mocker}('${specifier}') declares another double for a boundary that has a shared one. ${shared.use}`,
        })
      },
    }
  },
}

// Where an expect() under one of these runs only on some runs: the branch a node sits in, keyed by the parent's type
const CONDITIONAL_BRANCHES = {
  IfStatement: ['consequent', 'alternate'],
  ConditionalExpression: ['consequent', 'alternate'],
  LogicalExpression: ['right'],
  SwitchCase: ['consequent'],
  CatchClause: ['body'],
}

// A test function made with test.extend(...) under another name is not recognised: its body counts as helper code. No
// test here uses one; add its name when one does.
const TEST_CALLS = new Set(['it', 'test'])
const FUNCTIONS = new Set(['FunctionExpression', 'ArrowFunctionExpression'])

/** it(...), test.only(...), it.each(rows)(...): a call that registers a test case */
const isTestCall = (node) => {
  if (node?.type !== 'CallExpression') return false
  let callee = node.callee
  while (callee?.type === 'MemberExpression' || callee?.type === 'CallExpression') {
    callee = callee.type === 'MemberExpression' ? callee.object : callee.callee
  }
  return callee?.type === 'Identifier' && TEST_CALLS.has(callee.name)
}

/**
 * The innermost conditional branch (its parent's type, such as 'CatchClause') between the node and the test case whose
 * body holds it, or undefined when there is none
 */
const conditionalBranch = (node) => {
  let branchType
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (FUNCTIONS.has(child.type) && isTestCall(parent) && parent.arguments.includes(child)) return branchType
    const branches = CONDITIONAL_BRANCHES[parent.type]
    if (!branches || branchType) continue
    for (const branch of branches) {
      const value = parent[branch]
      if (value === child || (Array.isArray(value) && value.includes(child))) branchType = parent.type
    }
  }
  // A helper outside any test case: its branches follow its arguments, which the tests pick
  return undefined
}

/** expect(...), expect.soft(...) or expect.poll(...): a call that asserts */
const expectName = (callee) => {
  if (callee?.type === 'Identifier' && callee.name === 'expect') return 'expect()'
  if (
    callee?.type === 'MemberExpression' &&
    callee.object?.type === 'Identifier' &&
    callee.object.name === 'expect' &&
    callee.property?.type === 'Identifier' &&
    (callee.property.name === 'soft' || callee.property.name === 'poll')
  ) {
    return `expect.${callee.property.name}()`
  }
  return undefined
}

const noConditionalExpect = {
  meta: {
    type: 'problem',
    docs: { description: 'Every expect() in a test runs on every run.' },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = expectName(node.callee)
        if (!name) return
        const branchType = conditionalBranch(node)
        if (!branchType) return
        const fix =
          branchType === 'CatchClause'
            ? 'Assert the failure itself instead of catching it: await expect(promise).rejects.toThrow(...) (or .rejects.toMatchObject(...)) for a promise, expect(() => call()).toThrow(...) for a synchronous call.'
            : 'Pin the input so the outcome is known and assert it unconditionally: vi.setSystemTime(...) for the clock, a fixture for the data, an it.each row (or a separate it) per case, or filter a list before the loop that asserts on it.'
        context.report({
          node,
          message: `This ${name} runs only when the branch is taken, so whether the test checks anything can depend on the clock, the machine or the data (gekichumai/dxrating#712 asserted Retry-After only when CI ran inside the 4:00-7:00 JST window). ${fix}`,
        })
      },
    }
  },
}

// The one owner of throwaway databases in backend tests, and the setup that creates the shared test database once
const DATABASE_OWNERS = ['apps/backend/src/test/scratch-database.ts', 'apps/backend/src/test/setup.ts']
const DATABASE_DDL = /\b(?:CREATE|DROP)\s+DATABASE\b/i

const scratchDatabase = {
  meta: {
    type: 'problem',
    docs: { description: 'A test creates and drops a throwaway database only through withScratchDatabases().' },
    schema: [],
  },
  create(context) {
    const filename = context.filename.replaceAll('\\', '/')
    if (DATABASE_OWNERS.some((owner) => filename.endsWith(owner))) return {}
    const check = (node, text) => {
      if (!DATABASE_DDL.test(text)) return
      context.report({
        node,
        message:
          'Create a throwaway database with withScratchDatabases() from apps/backend/src/test/scratch-database.ts, which also drops it. Pool.end() returns before its connections close, so a DROP DATABASE ... WITH (FORCE) after it kills one mid-close, and its uncaught FATAL 57P01 fails the whole backend run although every test passed (cloud-save-schema.test.ts, five Backend CI runs to 2026-12-04).',
      })
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value)
      },
      TemplateLiteral(node) {
        check(node, node.quasis.map((quasi) => quasi.value.cooked ?? '').join('${}'))
      },
    }
  },
}

export default {
  meta: { name: 'test-boundaries' },
  rules: {
    'no-own-module-mock': noOwnModuleMock,
    'shared-test-double': sharedTestDouble,
    'no-conditional-expect': noConditionalExpect,
    'scratch-database': scratchDatabase,
  },
}