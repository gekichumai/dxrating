import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const COMMAND_LINE_DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/dxrating_test'
const ENV_LOCAL_DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/dxrating'
const ENV_DATABASE_URL = 'postgres://postgres:postgres@localhost:5432/dxrating_env'
const VAULT_DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:54329/dxrating'
const originalEnv = { ...process.env }
let workingDirectory: string

type EnvFiles = { '.env'?: string; '.env.local'?: string; vault?: string }

const loadConfig = async (env: Record<string, string | undefined>, files: EnvFiles = {}) => {
  for (const [name, contents] of Object.entries(files)) writeFileSync(join(workingDirectory, name), contents)
  vi.spyOn(process, 'cwd').mockReturnValue(workingDirectory)
  process.env = {
    ...originalEnv,
    DATABASE_URL: COMMAND_LINE_DATABASE_URL,
    BETTER_AUTH_SECRET: 'test-secret',
    BETTER_AUTH_URL: 'http://localhost:3001',
    FRONTEND_URL: 'http://localhost:5173',
    ...env,
  }
  return (await import('../config')).config
}

beforeEach(() => {
  workingDirectory = mkdtempSync(join(tmpdir(), 'dxrating-config-'))
})

afterEach(() => {
  process.env = { ...originalEnv }
  vi.restoreAllMocks()
  vi.resetModules()
  rmSync(workingDirectory, { recursive: true, force: true })
})

describe('config', () => {
  it('treats blank optional URL environment variables as unset', async () => {
    const config = await loadConfig({ PASSKEY_RP_ID: '', PASSKEY_ORIGIN: '' })

    expect(config.auth.passkey.rpID).toBeUndefined()
    expect(config.auth.passkey.origin).toBeUndefined()
  })

  // gekichumai/dxrating#713: `DATABASE_URL=… pnpm net-assets:backfill` ran against the database in .env.local.
  it.each(['development', 'production', 'test'])(
    'lets an explicit DATABASE_URL beat .env.local under NODE_ENV=%s',
    async (nodeEnv) => {
      const config = await loadConfig(
        { NODE_ENV: nodeEnv },
        { '.env.local': `DATABASE_URL=${ENV_LOCAL_DATABASE_URL}\n` },
      )

      expect(config.databaseUrl).toBe(COMMAND_LINE_DATABASE_URL)
    },
  )

  it('fills unset variables from .env.local, which beats .env', async () => {
    const config = await loadConfig(
      { NODE_ENV: 'development', DATABASE_URL: undefined, GOOGLE_CLIENT_ID: undefined },
      {
        '.env': `DATABASE_URL=${ENV_DATABASE_URL}\nGOOGLE_CLIENT_ID=from-env\n`,
        '.env.local': `DATABASE_URL=${ENV_LOCAL_DATABASE_URL}\n`,
      },
    )

    expect(config.databaseUrl).toBe(ENV_LOCAL_DATABASE_URL)
    expect(config.auth.google.clientId).toBe('from-env')
  })

  it('lets the VAULT_SECRET_PATH file beat the process environment', async () => {
    const config = await loadConfig(
      { NODE_ENV: 'production', VAULT_SECRET_PATH: 'vault' },
      { '.env.local': `DATABASE_URL=${ENV_LOCAL_DATABASE_URL}\n`, vault: `DATABASE_URL=${VAULT_DATABASE_URL}\n` },
    )

    expect(config.databaseUrl).toBe(VAULT_DATABASE_URL)
  })

  it('refuses a VAULT_SECRET_PATH that names no file', async () => {
    await expect(loadConfig({ VAULT_SECRET_PATH: 'missing-vault' })).rejects.toThrow('VAULT_SECRET_PATH names')
  })

  it('leaves process.env as the caller set it', async () => {
    await loadConfig(
      { NODE_ENV: 'development' },
      { '.env.local': `DATABASE_URL=${ENV_LOCAL_DATABASE_URL}\nGITHUB_CLIENT_ID=from-env-local\n` },
    )

    expect(process.env.DATABASE_URL).toBe(COMMAND_LINE_DATABASE_URL)
    expect(process.env.GITHUB_CLIENT_ID).toBe(originalEnv.GITHUB_CLIENT_ID)
  })

  it('gives readers outside the schema the .env.local value, under a process environment set later', async () => {
    await loadConfig(
      { NODE_ENV: 'development', ASSETS_BASE_DIR: undefined, ASSETS_REMOTE_URL: undefined },
      { '.env.local': 'ASSETS_BASE_DIR=/from/env-local\nASSETS_REMOTE_URL=http://from-env-local.invalid\n' },
    )
    const { currentEnvironment } = await import('../config')
    process.env.ASSETS_REMOTE_URL = 'http://set-later.invalid'

    expect(currentEnvironment().ASSETS_BASE_DIR).toBe('/from/env-local')
    expect(currentEnvironment().ASSETS_REMOTE_URL).toBe('http://set-later.invalid')
  })
})