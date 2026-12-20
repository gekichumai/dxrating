import { z } from 'zod'
import { persisted } from '@/utils/persisted'

/** What caused a request: a successful import, or the installed app opening */
export type PersistentStorageTrigger = 'import' | 'launch'

/** The last time this browser asked to keep the site's storage, and whether it asked from the installed app */
const lastRequest = persisted(
  'storage-persist-last-request',
  z.object({ at: z.number(), standalone: z.boolean() }),
  null,
)

/** How long after a request that left the storage best-effort an import asks again */
export const PERSIST_RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000

let requestedThisPage = false

/** Whether the site runs as an installed app: the manifest's `display: standalone`, or an iOS Home Screen web app */
export const isStandalone = (): boolean => {
  try {
    if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true
    return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
  } catch {
    return false
  }
}

/** The `persistent-storage` permission's state, or `null` where the browser cannot report it (Safari) */
const permissionState = async (): Promise<PermissionState | null> => {
  try {
    if (typeof navigator.permissions?.query !== 'function') return null
    const status = await navigator.permissions.query({ name: 'persistent-storage' as PermissionName })
    return status.state
  } catch {
    return null
  }
}

/**
 * Asks the browser to keep this site's storage (`navigator.storage.persist()`) once the player has scores worth keeping
 * (meta#99). Without it Safari deletes the scores a player imported after 7 days without a visit, and any browser may
 * evict them when the disk runs low.
 *
 * Chrome and Safari never ask the player. They decide from their own signals (installed, bookmarked, engagement), so a
 * refusal there means "not yet", and asking again later can succeed. Firefox asks the player and records a refusal as
 * the `denied` permission state. So it asks:
 *
 * - never when the storage is already persistent or the permission is `denied`;
 * - after an import: the first time; again once the app is installed (the last request came from a browser tab, this
 *   one from the installed app); and again {@link PERSIST_RETRY_AFTER_MS} after the last request;
 * - when the installed app opens: only when an earlier import asked from a browser tab, so a player who installs the
 *   app after importing is asked from the app without importing again.
 *
 * At most once per page. Resolves to the browser's answer, or `null` when it did not ask. It never throws or rejects.
 */
export const requestPersistentStorage = async (trigger: PersistentStorageTrigger): Promise<boolean | null> => {
  if (requestedThisPage) return null
  try {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (typeof storage?.persist !== 'function') return null

    const standalone = isStandalone()
    const last = lastRequest.get()
    const installedSinceLast = standalone && last !== null && !last.standalone
    const due =
      trigger === 'launch'
        ? installedSinceLast
        : last === null || installedSinceLast || Date.now() - last.at >= PERSIST_RETRY_AFTER_MS
    if (!due) return null

    requestedThisPage = true
    if (typeof storage.persisted === 'function' && (await storage.persisted())) return null
    if ((await permissionState()) === 'denied') return null

    lastRequest.set({ at: Date.now(), standalone })
    return await storage.persist()
  } catch {
    // A browser that throws or rejects here leaves the storage as it was
    return null
  }
}

/** Forgets the in-page guard, for tests */
export const resetPersistentStorageRequestForTests = () => {
  requestedThisPage = false
}