import { VersionEnum } from '@gekichumai/dxdata'
import { LATEST_REGION_VERSIONS as DOMAIN_LATEST_REGION_VERSIONS } from '@gekichumai/maimai-domain'
import { createContext, type FC, type PropsWithChildren, useCallback, useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { persisted } from '@/utils/persisted'

type AppContext = AppContextStates & AppContextFns

export type DXVersion =
  | 'festival-plus'
  | 'buddies'
  | 'buddies-plus'
  | 'prism'
  | 'prism-plus'
  | 'circle'
  | 'circle-plus'
  | 'magical'

export type Region = 'jp' | 'intl' | 'cn' | '_generic'

export const DXVersionToDXDataVersionEnumMap: Record<DXVersion, VersionEnum> = {
  'festival-plus': VersionEnum.FESTiVALPLUS,
  buddies: VersionEnum.BUDDiES,
  'buddies-plus': VersionEnum.BUDDiESPLUS,
  prism: VersionEnum.PRiSM,
  'prism-plus': VersionEnum.PRiSMPLUS,
  circle: VersionEnum.CiRCLE,
  'circle-plus': VersionEnum.CiRCLEPLUS,
  magical: VersionEnum.MAGiCAL,
}

const toDXVersion = (version: VersionEnum): DXVersion => {
  const entry = Object.entries(DXVersionToDXDataVersionEnumMap).find(([, value]) => value === version)
  if (!entry) throw new Error(`No DXVersion for ${version}`)
  return entry[0] as DXVersion
}

/** The version each region runs now, from the shared table in @gekichumai/maimai-domain */
export const LATEST_REGION_VERSIONS = {
  jp: toDXVersion(DOMAIN_LATEST_REGION_VERSIONS.jp),
  intl: toDXVersion(DOMAIN_LATEST_REGION_VERSIONS.intl),
  cn: toDXVersion(DOMAIN_LATEST_REGION_VERSIONS.cn),
} satisfies Record<Exclude<Region, '_generic'>, DXVersion>

/**
 * A regional choice always uses the version that region runs now, so a server moving to a new version moves everyone
 * on it the next time LATEST_REGION_VERSIONS changes, with no stored version to go stale. Only the Generic region keeps
 * the version the user picked.
 */
export function resolveAppContext(state: AppContextStates): AppContextStates {
  if (state.region === '_generic') return state
  const version = LATEST_REGION_VERSIONS[state.region]
  return state.version === version ? state : { ...state, version }
}

export interface AppContextStates {
  version: DXVersion
  region: Region
}

interface AppContextFns {
  /** False on the server and until the stored choice has been applied after mount: the region is the default until then */
  hydrated: boolean
  setVersionAndRegion: (version: DXVersion, region: Region) => void
}

export const AppContext = createContext<AppContext>({
  version: LATEST_REGION_VERSIONS.jp,
  region: 'jp',
  hydrated: false,
  setVersionAndRegion: () => {
    throw new Error('AppContext not initialized')
  },
})

/** The version and region of server renders and of the first client render, before stored preferences apply */
export function getDefaultAppContext(): AppContextStates {
  return {
    version: LATEST_REGION_VERSIONS.jp,
    region: 'jp',
  }
}

function isAppContextStates(value: unknown): value is AppContextStates {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<AppContextStates>
  return (
    typeof candidate.version === 'string' &&
    Object.hasOwn(DXVersionToDXDataVersionEnumMap, candidate.version) &&
    ['jp', 'intl', 'cn', '_generic'].includes(candidate.region ?? '')
  )
}

const storedAppContext = persisted('app-context', z.custom<AppContextStates>(isAppContextStates), null)

export function readStoredAppContext(): AppContextStates {
  const stored = storedAppContext.get()
  if (!stored) return getDefaultAppContext()
  const resolved = resolveAppContext(stored)
  if (resolved !== stored) storedAppContext.set(resolved)
  return resolved
}

export const AppContextProvider: FC<PropsWithChildren<object>> = ({ children }) => {
  const [state, setState] = useState<AppContextStates>(() => getDefaultAppContext())

  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    const stored = readStoredAppContext()
    setState(stored)
    setHydrated(true)
  }, [])

  const setVersionAndRegion = useCallback((version: DXVersion, region: Region) => {
    const next = resolveAppContext({ version, region })
    setState(next)
    storedAppContext.set(next)
  }, [])

  const value = useMemo<AppContext>(
    () => ({
      version: state.version,

      region: state.region ?? 'jp',
      hydrated,
      setVersionAndRegion,
    }),
    [state, hydrated, setVersionAndRegion],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}