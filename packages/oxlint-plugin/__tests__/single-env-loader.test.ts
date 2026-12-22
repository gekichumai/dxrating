import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { describe, it } from 'vite-plus/test'
import plugin from '../index.ts'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } })
const secondLoader = { message: /^Settings load only in apps\/backend\/src\/config\.ts/ }

tester.run('single-env-loader', plugin.rules['single-env-loader'], {
  valid: [
    "import { config } from '../src/config'",
    "import { config, resolveEnvironment } from '../../src/config'",
    "import { promisify } from 'node:util'",
    'const url = config.databaseUrl',
    'const env = process.env',
  ],
  invalid: [
    { code: "import * as dotenv from 'dotenv'", errors: [secondLoader] },
    { code: "import 'dotenv/config'", errors: [secondLoader] },
    { code: "const dotenv = await import('dotenv')", errors: [secondLoader] },
    { code: "import { parseEnv } from 'node:util'", errors: [secondLoader] },
    { code: "process.loadEnvFile('.env.local')", errors: [secondLoader] },
    { code: "import util from 'node:util'\nutil.parseEnv(text)", errors: [secondLoader] },
    { code: "const dotenv = require('dotenv')", errors: [secondLoader] },
  ],
})

const processEnvRead = { message: /^Read settings through apps\/backend\/src\/config\.ts, not process\.env/ }

tester.run('settings-from-config', plugin.rules['settings-from-config'], {
  valid: [
    'const url = config.databaseUrl',
    'const dir = currentEnvironment().ASSETS_BASE_DIR',
    'const cwd = process.cwd()',
    'const env = other.env',
  ],
  invalid: [
    { code: 'const dir = process.env.ASSETS_BASE_DIR', errors: [processEnvRead] },
    { code: "const mode = process.env['NODE_ENV']", errors: [processEnvRead] },
    { code: 'const { SENTRY_DSN } = process.env', errors: [processEnvRead] },
    { code: "const env = process['env']", errors: [processEnvRead] },
  ],
})