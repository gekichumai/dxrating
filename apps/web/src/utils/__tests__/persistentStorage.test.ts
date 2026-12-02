import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestPersistentStorageOnce, resetPersistentStorageRequestForTests } from '../persistentStorage'

const stubStorage = (storage: Partial<StorageManager> | undefined) => {
  vi.stubGlobal('navigator', { ...globalThis.navigator, storage })
}

describe('requestPersistentStorageOnce', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPersistentStorageRequestForTests()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks the browser once and reports its answer', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(false) })

    await expect(requestPersistentStorageOnce()).resolves.toBe(true)
    await expect(requestPersistentStorageOnce()).resolves.toBeNull()
    expect(persist).toHaveBeenCalledOnce()
  })

  it('never asks again in this browser, even after a refusal on an earlier page', async () => {
    const persist = vi.fn().mockResolvedValue(false)
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(false) })

    await expect(requestPersistentStorageOnce()).resolves.toBe(false)
    resetPersistentStorageRequestForTests()
    await expect(requestPersistentStorageOnce()).resolves.toBeNull()
    expect(persist).toHaveBeenCalledOnce()
  })

  it('does not ask when the storage is already persistent', async () => {
    const persist = vi.fn()
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(true) })

    await expect(requestPersistentStorageOnce()).resolves.toBeNull()
    expect(persist).not.toHaveBeenCalled()
  })

  it('does nothing where the API is missing', async () => {
    stubStorage(undefined)

    await expect(requestPersistentStorageOnce()).resolves.toBeNull()
  })

  it('never throws or rejects when the browser does', async () => {
    stubStorage({
      persist: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')),
      persisted: vi.fn().mockResolvedValue(false),
    })
    await expect(requestPersistentStorageOnce()).resolves.toBeNull()

    resetPersistentStorageRequestForTests()
    window.localStorage.clear()
    stubStorage({
      persist: vi.fn(() => {
        throw new TypeError('blocked')
      }),
    })
    await expect(requestPersistentStorageOnce()).resolves.toBeNull()
  })
})