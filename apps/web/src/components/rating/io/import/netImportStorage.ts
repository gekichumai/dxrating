import { z } from 'zod'
import { persisted } from '@/utils/persisted'
import { netSyncStateSchema } from './netAutoImportPolicy'

/** The SEGA ID the visitor chose to remember for maimai NET imports */
export const netCredentials = persisted(
  'import-net-records',
  z.object({ region: z.enum(['jp', 'intl']).catch('intl'), username: z.string(), password: z.string() }),
  null,
)

/** `true` is what older builds stored for `'replace'` */
export const netAutoImport = persisted(
  'rating-auto-import-from-net',
  z.union([z.boolean(), z.enum(['replace', 'merge'])]),
  false,
)

/** When the last maimai NET import succeeded, in epoch milliseconds */
export const netImportLastSuccess = persisted('net-import-last-success', z.number(), null)

/** The automatic import's failures since the last success, which pace or pause it (`netAutoImportPolicy`) */
export const netAutoImportFailures = persisted('net-auto-import-failures', netSyncStateSchema, null)

/**
 * The saved credentials SEGA locked out a moment ago: `credentialsFingerprint` → when imports with them may sign in
 * again (epoch milliseconds). Typed credentials that are not saved are held in the tab only. See `netLoginHold.tsx`
 */
export const netLoginHolds = persisted('net-login-holds', z.record(z.string(), z.number()), null)

export type NetLoginHolds = Record<string, number>