import type { RuleTester } from 'vite-plus/lint/plugins-dev'

type Rule = Parameters<RuleTester['run']>[1]

const MESSAGE =
  'Settings load only in apps/backend/src/config.ts: one precedence (.env < .env.local < the process environment < the VAULT_SECRET_PATH file) that never writes to process.env, so a DATABASE_URL on the command line cannot be replaced by .env.local (gekichumai/dxrating#713). Import `config` from src/config.ts, or call its `currentEnvironment()` for a variable outside the schema, instead of loading env files here.'

const PROCESS_ENV_MESSAGE =
  'Read settings through apps/backend/src/config.ts, not process.env: `config` for a setting in its schema, `currentEnvironment()` for any other variable. config.ts never writes .env or .env.local into process.env, so process.env misses what a developer set in .env.local (gekichumai/dxrating#713).'

const isDotenv = (source: string) => source === 'dotenv' || source.startsWith('dotenv/')

/**
 * Flags every env-file loader in the backend other than src/config.ts: dotenv (import, dynamic import, require),
 * process.loadEnvFile, util.parseEnv.
 */
export const singleEnvLoader: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'The backend loads env files only in src/config.ts, with one precedence.' },
    schema: [],
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = node.source.value
        if (isDotenv(source)) {
          context.report({ node, message: MESSAGE })
          return
        }
        if (source !== 'node:util' && source !== 'util') return
        for (const specifier of node.specifiers) {
          if (specifier.type !== 'ImportSpecifier') continue
          const imported = specifier.imported.type === 'Identifier' ? specifier.imported.name : specifier.imported.value
          if (imported === 'parseEnv') context.report({ node: specifier, message: MESSAGE })
        }
      },
      ImportExpression(node) {
        if (node.source.type === 'Literal' && typeof node.source.value === 'string' && isDotenv(node.source.value)) {
          context.report({ node, message: MESSAGE })
        }
      },
      CallExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'require') return
        const [source] = node.arguments
        if (source?.type === 'Literal' && typeof source.value === 'string' && isDotenv(source.value)) {
          context.report({ node, message: MESSAGE })
        }
      },
      MemberExpression(node) {
        if (node.computed || node.property.type !== 'Identifier') return
        if (node.property.name !== 'loadEnvFile' && node.property.name !== 'parseEnv') return
        if (node.object.type !== 'Identifier' || !['process', 'util'].includes(node.object.name)) return
        context.report({ node, message: MESSAGE })
      },
    }
  },
}

/**
 * Flags process.env in backend source other than src/config.ts and tests. config.ts merges the env files under the
 * process environment without writing them into process.env, so a reader of process.env sees no .env.local value.
 */
export const settingsFromConfig: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Backend source reads settings from src/config.ts, never from process.env.' },
    schema: [],
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (node.object.type !== 'Identifier' || node.object.name !== 'process') return
        const property = node.property
        const name =
          property.type === 'Identifier' && !node.computed
            ? property.name
            : property.type === 'Literal'
              ? property.value
              : undefined
        if (name === 'env') context.report({ node, message: PROCESS_ENV_MESSAGE })
      },
    }
  },
}