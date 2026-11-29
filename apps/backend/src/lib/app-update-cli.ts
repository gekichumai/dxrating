import {
  APP_UPDATE_PLATFORMS,
  AppUpdatePolicyWriteSchema,
  compareAppVersions,
  isAppUpdatePlatform,
  isAppVersion,
  type AppUpdatePlatform,
  type AppUpdatePolicyWrite,
} from '@gekichumai/api-contract'

/**
 * The pure half of the app update operator CLI (`src/app-update-set.ts`): reading its arguments and working out the
 * policy a command leaves stored. Kept apart from the database so every rule is unit-tested.
 */

export const APP_UPDATE_USAGE = `Usage: pnpm --filter @gekichumai/backend app-update <platform> <command> [options]
In the production image: node dist/app-update-set.js <platform> <command> [options]

Platforms: ${APP_UPDATE_PLATFORMS.join(', ')}

Commands:
  show                       Print the stored policy and the public answer
  announce <version>         Offer <version> to every older app (a gentle banner, once per version)
      --summary <lang>=<text>      One-line changelog, repeatable (en is required when any is given)
      --changelog <lang>=<file>    Detailed changelog in Markdown from a file, repeatable
      --store-url <url>            The store page (default: the app's App Store page)
      --force-below <version>      Also force every app below <version> to update (emergency only)
  force <version>            EMERGENCY: every app below <version> must update before it can be used.
                             <version> must not be above the announced latest version
  unforce                    Stop forcing; keep the announcement
  off                        Nothing announced, nothing forced (removes the policy)

Options for every write:
  --by <name>                Who made the change (default: the shell user)
  --dry-run                  Print what would be stored without writing`

/** What the database holds for a platform, in the write schema's shape */
export interface StoredAppUpdatePolicy {
  readonly latestVersion: string | null
  readonly minimumVersion: string | null
  readonly storeUrl: string | null
  readonly summary: Record<string, string>
  readonly changelogMarkdown: Record<string, string>
}

export type AppUpdateCommand =
  | { readonly kind: 'show' }
  | {
      readonly kind: 'announce'
      readonly version: string
      /** Undefined keeps the stored text when the version is unchanged and clears it for a new version */
      readonly summary?: Record<string, string>
      /** Language tag to Markdown file path */
      readonly changelogFiles?: Record<string, string>
      readonly storeUrl?: string
      readonly forceBelow?: string
    }
  | { readonly kind: 'force'; readonly version: string }
  | { readonly kind: 'unforce' }
  | { readonly kind: 'off' }

export interface AppUpdateInvocation {
  readonly platform: AppUpdatePlatform
  readonly command: AppUpdateCommand
  readonly by?: string
  readonly dryRun: boolean
}

const parsePairs = (values: readonly string[], option: string): Record<string, string> | string => {
  const pairs: Record<string, string> = {}
  for (const value of values) {
    const separator = value.indexOf('=')
    if (separator <= 0) return `${option} takes <lang>=<value>, got ${JSON.stringify(value)}`
    pairs[value.slice(0, separator)] = value.slice(separator + 1)
  }
  return pairs
}

/** Reads the CLI arguments (after the script name); a string is the error to print with the usage */
export const parseAppUpdateArgs = (argv: readonly string[]): AppUpdateInvocation | string => {
  const positional: string[] = []
  const options = new Map<string, string[]>()
  let dryRun = false
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!
    if (argument === '--dry-run') {
      dryRun = true
    } else if (argument.startsWith('--')) {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) return `${argument} needs a value`
      options.set(argument, [...(options.get(argument) ?? []), value])
      index++
    } else {
      positional.push(argument)
    }
  }
  const [platform, commandName, version, ...extra] = positional
  if (!platform || !isAppUpdatePlatform(platform)) return `Unknown platform ${JSON.stringify(platform ?? '')}`
  if (extra.length > 0) return `Unexpected arguments: ${extra.join(' ')}`
  const known = new Set(['--by'])
  if (commandName === 'announce')
    for (const option of ['--summary', '--changelog', '--store-url', '--force-below']) known.add(option)
  for (const option of options.keys())
    if (!known.has(option)) return `${option} does not apply to ${commandName ?? 'this command'}`
  const single = (option: string) => {
    const values = options.get(option)
    return values && values.length > 1 ? null : values?.[0]
  }
  for (const option of ['--by', '--store-url', '--force-below']) {
    if (single(option) === null) return `${option} can be given once`
  }
  const by = single('--by') ?? undefined
  const needsVersion = commandName === 'announce' || commandName === 'force'
  if (needsVersion && !isAppVersion(version))
    return `${commandName} needs a version like 1.2.3, got ${JSON.stringify(version ?? '')}`
  if (!needsVersion && version !== undefined) return `${commandName} takes no version`

  let command: AppUpdateCommand
  switch (commandName) {
    case 'show':
    case 'unforce':
    case 'off':
      command = { kind: commandName }
      break
    case 'force':
      command = { kind: 'force', version: version! }
      break
    case 'announce': {
      const summary = options.has('--summary') ? parsePairs(options.get('--summary')!, '--summary') : undefined
      if (typeof summary === 'string') return summary
      const changelogFiles = options.has('--changelog')
        ? parsePairs(options.get('--changelog')!, '--changelog')
        : undefined
      if (typeof changelogFiles === 'string') return changelogFiles
      const forceBelow = single('--force-below') ?? undefined
      if (forceBelow !== undefined && !isAppVersion(forceBelow)) {
        return `--force-below needs a version like 1.2.3, got ${JSON.stringify(forceBelow)}`
      }
      command = {
        kind: 'announce',
        version: version!,
        ...(summary ? { summary } : {}),
        ...(changelogFiles ? { changelogFiles } : {}),
        ...(single('--store-url') ? { storeUrl: single('--store-url')! } : {}),
        ...(forceBelow ? { forceBelow } : {}),
      }
      break
    }
    default:
      return `Unknown command ${JSON.stringify(commandName ?? '')}`
  }
  return { platform, command, ...(by ? { by } : {}), dryRun }
}

export type NextPolicy =
  | { readonly kind: 'write'; readonly policy: AppUpdatePolicyWrite }
  | { readonly kind: 'delete' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'rejected'; readonly message: string }

const EMPTY: StoredAppUpdatePolicy = {
  latestVersion: null,
  minimumVersion: null,
  storeUrl: null,
  summary: {},
  changelogMarkdown: {},
}

const validated = (candidate: StoredAppUpdatePolicy): NextPolicy => {
  const result = AppUpdatePolicyWriteSchema.safeParse(candidate)
  if (result.success) return { kind: 'write', policy: result.data }
  return { kind: 'rejected', message: result.error.issues.map((issue) => issue.message).join('; ') }
}

/**
 * The policy a write command leaves stored. `changelogMarkdown` is the text of the `--changelog` files, read by the
 * caller. Announcing a new version drops the text of the previous one unless new text is given; the minimum version
 * stays (and must still be at most the new latest).
 */
export const nextAppUpdatePolicy = (
  stored: StoredAppUpdatePolicy | null,
  command: Exclude<AppUpdateCommand, { kind: 'show' }>,
  changelogMarkdown?: Record<string, string>,
): NextPolicy => {
  const current = stored ?? EMPTY
  switch (command.kind) {
    case 'off':
      return stored ? { kind: 'delete' } : { kind: 'unchanged' }
    case 'unforce':
      if (current.minimumVersion === null) return { kind: 'unchanged' }
      return validated({ ...current, minimumVersion: null })
    case 'force':
      if (current.latestVersion === null || compareAppVersions(command.version, current.latestVersion) > 0) {
        return {
          kind: 'rejected',
          message: `Announce ${command.version} or later first (announce ${command.version} --force-below ${command.version} does both)`,
        }
      }
      return validated({ ...current, minimumVersion: command.version })
    case 'announce': {
      const sameVersion = current.latestVersion === command.version
      return validated({
        latestVersion: command.version,
        minimumVersion: command.forceBelow ?? current.minimumVersion,
        storeUrl: command.storeUrl ?? current.storeUrl,
        summary: command.summary ?? (sameVersion ? current.summary : {}),
        changelogMarkdown: changelogMarkdown ?? (sameVersion ? current.changelogMarkdown : {}),
      })
    }
  }
}

/**
 * What the operator must not miss about forcing after a write: a new minimum locks older apps out (an emergency
 * tool), and a write that keeps an earlier minimum (a routine `announce` after a `force`) is still forcing.
 */
export const forcingNotice = (
  platform: string,
  stored: StoredAppUpdatePolicy | null,
  next: NextPolicy,
): string | null => {
  if (next.kind !== 'write' || next.policy.minimumVersion === null) return null
  const minimum = next.policy.minimumVersion
  if (minimum !== stored?.minimumVersion) {
    return (
      `FORCED UPDATE: every ${platform} app below ${minimum} will show only "update required" until it is updated. ` +
      `Use this for emergencies only, and switch it off with \`${platform} unforce\` as soon as you can.`
    )
  }
  return (
    `STILL FORCING: every ${platform} app below ${minimum} still shows only "update required" (set earlier). ` +
    `Run \`${platform} unforce\` to stop forcing and keep the announcement.`
  )
}