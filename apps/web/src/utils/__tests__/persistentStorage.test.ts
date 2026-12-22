import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  PERSIST_RETRY_AFTER_MS,
  requestPersistentStorage,
  resetPersistentStorageRequestForTests,
} from '../persistentStorage'

const stubStorage = (
  storage: Partial<StorageManager> | undefined,
  { permission, standalone = false }: { permission?: PermissionState; standalone?: boolean } = {},
) => {
  vi.stubGlobal('navigator', {
    ...globalThis.navigator,
    storage,
    permissions: permission ? { query: vi.fn().mockResolvedValue({ state: permission }) } : undefined,
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: standalone && query === '(display-mode: standalone)' })),
  )
}

/** A new page load: the in-page guard is forgotten, the stored record is kept */
const nextPage = () => resetPersistentStorageRequestForTests()

describe('requestPersistentStorage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPersistentStorageRequestForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('asks after the first import, once per page, and reports the answer', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(false) })

    await expect(requestPersistentStorage('import')).resolves.toBe(true)
    await expect(requestPersistentStorage('import')).resolves.toBeNull()
    expect(persist).toHaveBeenCalledOnce()
  })

  it('does not ask again in a browser tab until the retry interval has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const persist = vi.fn().mockResolvedValue(false)
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(false) }, { permission: 'prompt' })

    await expect(requestPersistentStorage('import')).resolves.toBe(false)
    nextPage()
    vi.setSystemTime(Date.now() + PERSIST_RETRY_AFTER_MS - 1)
    await expect(requestPersistentStorage('import')).resolves.toBeNull()
    nextPage()
    vi.setSystemTime(Date.now() + 1)
    await expect(requestPersistentStorage('import')).resolves.toBe(false)
    expect(persist).toHaveBeenCalledTimes(2)
  })

  it('asks again when the installed app opens after a refusal in a browser tab, without another import', async () => {
    const persist = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const persisted = vi.fn().mockResolvedValue(false)
    stubStorage({ persist, persisted })

    await expect(requestPersistentStorage('import')).resolves.toBe(false)

    // The player installs the app: the same origin's storage, now opened standalone
    nextPage()
    stubStorage({ persist, persisted }, { standalone: true })
    await expect(requestPersistentStorage('launch')).resolves.toBe(true)

    // From the installed app on, only the retry interval asks again
    nextPage()
    await expect(requestPersistentStorage('launch')).resolves.toBeNull()
    nextPage()
    await expect(requestPersistentStorage('import')).resolves.toBeNull()
    expect(persist).toHaveBeenCalledTimes(2)
  })

  it('does not ask when the app opens before any import', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(false) }, { standalone: true })

    await expect(requestPersistentStorage('launch')).resolves.toBeNull()
    expect(persist).not.toHaveBeenCalled()

    // The first import inside the app still asks: the launch did not use up the page's request
    await expect(requestPersistentStorage('import')).resolves.toBe(true)
  })

  it('does not ask in a browser tab on launch', async () => {
    const persist = vi.fn().mockResolvedValue(false)
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(false) })

    await expect(requestPersistentStorage('import')).resolves.toBe(false)
    nextPage()
    await expect(requestPersistentStorage('launch')).resolves.toBeNull()
    expect(persist).toHaveBeenCalledOnce()
  })

  it('never asks once the player has refused a prompt (the permission is denied)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const persist = vi.fn().mockResolvedValue(false)
    const persisted = vi.fn().mockResolvedValue(false)
    stubStorage({ persist, persisted }, { permission: 'denied' })

    await expect(requestPersistentStorage('import')).resolves.toBeNull()
    nextPage()
    vi.setSystemTime(Date.now() + PERSIST_RETRY_AFTER_MS)
    stubStorage({ persist, persisted }, { permission: 'denied', standalone: true })
    await expect(requestPersistentStorage('import')).resolves.toBeNull()
    expect(persist).not.toHaveBeenCalled()
  })

  it('does not ask when the storage is already persistent', async () => {
    const persist = vi.fn()
    stubStorage({ persist, persisted: vi.fn().mockResolvedValue(true) })

    await expect(requestPersistentStorage('import')).resolves.toBeNull()
    expect(persist).not.toHaveBeenCalled()
  })

  it('does nothing where the API is missing', async () => {
    stubStorage(undefined)

    await expect(requestPersistentStorage('import')).resolves.toBeNull()
  })

  it('never throws or rejects when the browser does', async () => {
    stubStorage({
      persist: vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError')),
      persisted: vi.fn().mockResolvedValue(false),
    })
    await expect(requestPersistentStorage('import')).resolves.toBeNull()

    nextPage()
    window.localStorage.clear()
    stubStorage({
      persist: vi.fn(() => {
        throw new TypeError('blocked')
      }),
    })
    await expect(requestPersistentStorage('import')).resolves.toBeNull()

    nextPage()
    window.localStorage.clear()
    const persist = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', {
      ...globalThis.navigator,
      storage: { persist },
      permissions: { query: vi.fn().mockRejectedValue(new TypeError('unknown permission')) },
    })
    await expect(requestPersistentStorage('import')).resolves.toBe(true)
  })
})