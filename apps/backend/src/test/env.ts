// This file is loaded via vitest setupFiles BEFORE any test imports.
// It provides local defaults while preserving explicit CI/test-runner values.
import * as dotenv from 'dotenv'
import * as path from 'node:path'
import { assertSafeTestDatabaseUrl } from './test-database-safety'

// The one loader besides src/config.ts that dxrating/single-env-loader allows (.oxlintrc.json): it fills test-only
// defaults from .env.test and never overrides the process environment.
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), override: false })
assertSafeTestDatabaseUrl(process.env.DATABASE_URL)