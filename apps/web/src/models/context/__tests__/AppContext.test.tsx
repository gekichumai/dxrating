import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppContextProvider, type AppContextStates } from '../AppContext'
import { useAppContext } from '../useAppContext'

describe('AppContext', () => {
  const mockLocalStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
    length: 0,
    key: vi.fn(),
  }

  beforeEach(() => {
    vi.resetAllMocks()
    Object.defineProperty(window, 'localStorage', {
      value: mockLocalStorage,
      writable: true,
    })
  })

  it('should initialize with default values when localStorage is empty', () => {
    mockLocalStorage.getItem.mockReturnValue(null)

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('magical')
    expect(result.current.region).toBe('jp')
  })

  it.each([
    ['magical', 'jp', 'magical'],
    ['circle-plus', 'jp', 'magical'],
    ['buddies', 'jp', 'magical'],
    ['circle-plus', 'intl', 'circle-plus'],
    ['circle', 'intl', 'circle-plus'],
    ['prism-plus', 'cn', 'prism-plus'],
    ['prism', 'cn', 'prism-plus'],
    ['circle-plus', '_generic', 'circle-plus'],
    ['buddies', '_generic', 'buddies'],
  ])('restores %s in %s as %s', (version, region, expected) => {
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify({ version, region }))
    const { result } = renderHook(() => useAppContext(), { wrapper: AppContextProvider })
    expect(result.current.version).toBe(expected)
    expect(result.current.region).toBe(region)
  })

  it('should load values from localStorage if they exist', async () => {
    const storedState: AppContextStates = {
      version: 'buddies',
      region: '_generic',
    }
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify(storedState))

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    await waitFor(() => {
      expect(result.current.version).toBe('buddies')
      expect(result.current.region).toBe('_generic')
    })
  })

  it('should update localStorage when values change', () => {
    mockLocalStorage.getItem.mockReturnValue(null)

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    act(() => {
      result.current.setVersionAndRegion('buddies', '_generic')
    })

    expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
      'app-context',
      JSON.stringify({
        version: 'buddies',
        region: '_generic',
      }),
    )
  })

  it("uses the region's current version whatever version a regional choice names", () => {
    mockLocalStorage.getItem.mockReturnValue(null)

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    act(() => {
      result.current.setVersionAndRegion('circle', 'intl')
    })

    expect(result.current.version).toBe('circle-plus')
    expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
      'app-context',
      JSON.stringify({ version: 'circle-plus', region: 'intl' }),
    )
  })

  it('should keep in-memory state when localStorage writes fail', () => {
    mockLocalStorage.getItem.mockReturnValue(null)
    mockLocalStorage.setItem.mockImplementation(() => {
      throw new Error('storage unavailable')
    })

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    act(() => {
      result.current.setVersionAndRegion('prism', '_generic')
    })

    expect(result.current.version).toBe('prism')
    expect(result.current.region).toBe('_generic')
  })

  it('should handle malformed localStorage data', () => {
    mockLocalStorage.getItem.mockReturnValue('invalid json')

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('magical')
    expect(result.current.region).toBe('jp')
  })

  it('writes a stored CN PRiSM choice back as PRiSM PLUS, the CN latest', () => {
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify({ version: 'prism', region: 'cn' }))

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('prism-plus')
    expect(result.current.region).toBe('cn')
    expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
      'app-context',
      JSON.stringify({ version: 'prism-plus', region: 'cn' }),
    )
  })

  it('keeps the migrated CN choice when the storage write fails', () => {
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify({ version: 'prism', region: 'cn' }))
    mockLocalStorage.setItem.mockImplementation(() => {
      throw new Error('storage unavailable')
    })

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('prism-plus')
    expect(result.current.region).toBe('cn')
  })

  it('writes a stored International CiRCLE choice back as CiRCLE PLUS, the International latest', () => {
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify({ version: 'circle', region: 'intl' }))

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('circle-plus')
    expect(result.current.region).toBe('intl')
    expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
      'app-context',
      JSON.stringify({ version: 'circle-plus', region: 'intl' }),
    )
  })

  it('leaves a generic CiRCLE choice alone', () => {
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify({ version: 'circle', region: '_generic' }))

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('circle')
  })

  it('leaves a generic PRiSM choice alone', () => {
    mockLocalStorage.getItem.mockReturnValue(JSON.stringify({ version: 'prism', region: '_generic' }))

    const { result } = renderHook(() => useAppContext(), {
      wrapper: AppContextProvider,
    })

    expect(result.current.version).toBe('prism')
  })
})