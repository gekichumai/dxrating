import { z } from 'zod'
import { persisted } from '@/utils/persisted'

/** When this browser was asked to keep the site's storage; set once, so the request is never repeated */
const persistRequestedAt = persisted('storage-persist-requested-at', z.number(), null)

let requestedThisPage = false

/**
 * Asks the browser to keep this site's storage (`navigator.storage.persist()`), once per browser, after the player's
 * first successful import (meta#99). Without it Safari deletes the scores a player imported after 7 days without a
 * visit, and any browser may evict them when the disk runs low. Chrome and Safari answer from their own signals
 * (installed, bookmarked, engagement) without asking; Firefox asks the player, which is why it is never repeated.
 *
 * Resolves to the browser's answer, or `null` when it did not ask: already asked, storage already persistent, on the
 * server, or no API. It never throws and never rejects.
 */
export const requestPersistentStorageOnce = async (): Promise<boolean | null> => {
  if (requestedThisPage) return null
  requestedThisPage = true
  try {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (typeof storage?.persist !== 'function') return null
    if (persistRequestedAt.get() !== null) return null
    if (typeof storage.persisted === 'function' && (await storage.persisted())) return null

    persistRequestedAt.set(Date.now())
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