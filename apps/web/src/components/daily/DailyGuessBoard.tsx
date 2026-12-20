import type { DailyGuessFeedbackDto } from '@gekichumai/api-contract'
import { Autocomplete, ClickAwayListener, TextField, Tooltip } from '@mui/material'
import { type CSSProperties, type FC, useDeferredValue, useMemo, useState } from 'react'
import IconMdiArrowDown from '~icons/mdi/arrow-down'
import IconMdiArrowUp from '~icons/mdi/arrow-up'
import IconMdiInformationOutline from '~icons/mdi/information-outline'
import { MaterialSurface } from '@/components/global/MaterialSurface'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { type FlattenedSheet, useSheetsSearchEngine, useSongs } from '@/songs'

type Clue = keyof Pick<DailyGuessFeedbackDto, 'genre' | 'version' | 'bpm' | 'level' | 'artist'>
const CLUES: Clue[] = ['genre', 'version', 'bpm', 'level', 'artist']

const VERDICT_STYLE: Record<'match' | 'near' | 'miss', CSSProperties> = {
  match: { backgroundColor: 'color-mix(in oklab, var(--status-positive) 22%, transparent)' },
  near: { backgroundColor: 'color-mix(in oklab, var(--status-warning) 22%, transparent)' },
  miss: { backgroundColor: 'rgb(var(--ink-rgb) / 0.05)' },
}

export const SongGuessInput: FC<{ guessed: string[]; disabled: boolean; onGuess: (songId: string) => void }> = ({
  guessed,
  disabled,
  onGuess,
}) => {
  const locale = useLocale()
  const search = useSheetsSearchEngine()
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  // One option per song: the search returns charts
  const options = useMemo(() => {
    if (!deferredQuery.trim()) return []
    const seen = new Set(guessed)
    const songs: FlattenedSheet[] = []
    for (const sheet of search(deferredQuery)) {
      if (seen.has(sheet.songId) || sheet.category === '宴会場' || sheet.type.startsWith('utage')) continue
      seen.add(sheet.songId)
      songs.push(sheet)
      if (songs.length === 20) break
    }
    return songs
  }, [deferredQuery, guessed, search])

  return (
    <Autocomplete<FlattenedSheet>
      fullWidth
      disabled={disabled}
      options={options}
      filterOptions={(all) => all}
      open={query.trim().length > 0}
      inputValue={query}
      value={null}
      onInputChange={(_, value, reason) => setQuery(reason === 'input' ? value : '')}
      onChange={(_, sheet) => {
        if (!sheet) return
        setQuery('')
        onGuess(sheet.songId)
      }}
      getOptionLabel={(sheet) => sheet.title}
      getOptionKey={(sheet) => sheet.songId}
      noOptionsText={m.daily_noMatch({}, { locale })}
      renderOption={(attributes, sheet) => (
        <li {...attributes} key={sheet.songId}>
          <span className="flex min-w-0 flex-col">
            <span lang="ja" className="font-semibold break-words">
              {sheet.title}
            </span>
            <span lang="ja" className="text-xs text-fg-2 break-words">
              {sheet.artist}
            </span>
          </span>
        </li>
      )}
      renderInput={(params) => <TextField {...params} label={m.daily_inputLabel({}, { locale })} />}
    />
  )
}

const ClueValue: FC<{ guess: DailyGuessFeedbackDto; clue: Clue }> = ({ guess, clue }) => {
  switch (clue) {
    case 'genre':
      return <span lang="ja">{guess.genre.value}</span>
    case 'version':
      return <span>{guess.version.value}</span>
    case 'bpm':
      return <span className="num">{guess.bpm.value ?? '–'}</span>
    case 'level': {
      // The internal level (13.7), not the level label (13+): the near rule and the direction compare this number
      const { internalLevel, value } = guess.level
      return <span className="num">{internalLevel ? internalLevel.toFixed(1) : (value ?? '–')}</span>
    }
    case 'artist':
      return <span lang="ja">{guess.artist.value}</span>
  }
}

type Direction = 'higher' | 'lower'
type DirectedClue = Extract<Clue, 'version' | 'bpm' | 'level'>

/** What a direction means for each ordered clue, from the answer's side: faster, higher, newer… */
const useDirectionCopy = () => {
  const locale = useLocale()
  return {
    /** The short word on the cell's chip */
    chip: {
      bpm: {
        higher: m.daily_direction_chip_faster({}, { locale }),
        lower: m.daily_direction_chip_slower({}, { locale }),
      },
      level: {
        higher: m.daily_direction_chip_higher({}, { locale }),
        lower: m.daily_direction_chip_lower({}, { locale }),
      },
      version: {
        higher: m.daily_direction_chip_newer({}, { locale }),
        lower: m.daily_direction_chip_older({}, { locale }),
      },
    },
    /** The sentence screen readers hear after the verdict */
    spoken: {
      bpm: { higher: m.daily_direction_higher({}, { locale }), lower: m.daily_direction_lower({}, { locale }) },
      level: { higher: m.daily_direction_higher({}, { locale }), lower: m.daily_direction_lower({}, { locale }) },
      version: { higher: m.daily_direction_newer({}, { locale }), lower: m.daily_direction_older({}, { locale }) },
    },
    /** What "close" means, concretely, on a yellow cell's tooltip */
    near: {
      bpm: { higher: m.daily_near_bpm_faster({}, { locale }), lower: m.daily_near_bpm_slower({}, { locale }) },
      level: { higher: m.daily_near_level_higher({}, { locale }), lower: m.daily_near_level_lower({}, { locale }) },
      version: {
        higher: m.daily_near_version_newer({}, { locale }),
        lower: m.daily_near_version_older({}, { locale }),
      },
    },
  } satisfies Record<string, Record<DirectedClue, Record<Direction, string>>>
}

const DIRECTION_ICONS = { higher: IconMdiArrowUp, lower: IconMdiArrowDown } as const

const isDirectedClue = (clue: Clue): clue is DirectedClue => clue === 'version' || clue === 'bpm' || clue === 'level'

const CELL_CLASS =
  'flex min-w-0 flex-col items-start gap-1 rounded-[var(--radius-sm)] p-1 text-left text-xs leading-snug sm:p-1.5'

const ClueCell: FC<{ guess: DailyGuessFeedbackDto; clue: Clue; label: string }> = ({ guess, clue, label }) => {
  const locale = useLocale()
  const copy = useDirectionCopy()
  const { verdict } = guess[clue]
  const value = guess[clue]
  const direction: Direction | null = 'direction' in value ? value.direction : null
  const directed = direction && isDirectedClue(clue) ? { clue, direction } : null
  const verdicts = {
    match: m.daily_verdict_match({}, { locale }),
    near: m.daily_verdict_near({}, { locale }),
    miss: m.daily_verdict_miss({}, { locale }),
  }
  const nearHint = verdict === 'near' && directed ? copy.near[directed.clue][directed.direction] : null
  const [hintOpen, setHintOpen] = useState(false)
  const Arrow = directed ? DIRECTION_ICONS[directed.direction] : null

  const content = (
    <>
      <span className="flex w-full items-center gap-0.5 text-[0.6875rem] leading-tight text-fg-2">
        <span className="min-w-0 break-words">{label}</span>
        {nearHint && <IconMdiInformationOutline aria-hidden className="ml-auto size-3 shrink-0 opacity-70" />}
      </span>
      <span className="font-semibold break-words line-clamp-3">
        <ClueValue guess={guess} clue={clue} />
      </span>
      {directed && Arrow && (
        <span
          aria-hidden
          data-direction={directed.direction}
          className="mt-auto inline-flex max-w-full items-center gap-0.5 rounded-[var(--radius-xs)] bg-[rgb(var(--ink-rgb)/0.08)] py-px pl-0.5 pr-1 text-[0.6875rem] font-semibold leading-tight text-fg-1"
        >
          <Arrow className="size-3 shrink-0" />
          <span className="min-w-0 break-words">{copy.chip[directed.clue][directed.direction]}</span>
        </span>
      )}
      <span className="sr-only">
        {verdicts[verdict]}
        {directed && ` ${copy.spoken[directed.clue][directed.direction]}`}
      </span>
    </>
  )

  if (!nearHint) {
    return (
      <span className={CELL_CLASS} style={VERDICT_STYLE[verdict]} data-verdict={verdict}>
        {content}
      </span>
    )
  }
  // A yellow cell explains what "close" means for its clue: on hover, on keyboard focus and on a tap (a click opens it
  // too, so a quick tap that ends before the touch delay still shows it; a tap elsewhere closes it)
  return (
    <ClickAwayListener onClickAway={() => setHintOpen(false)}>
      <Tooltip
        title={nearHint}
        describeChild
        arrow
        open={hintOpen}
        onOpen={() => setHintOpen(true)}
        onClose={() => setHintOpen(false)}
        enterTouchDelay={0}
        leaveTouchDelay={4000}
      >
        <button
          type="button"
          className={`${CELL_CLASS} cursor-help border-none font-[inherit] text-fg-1 outline-offset-2`}
          style={VERDICT_STYLE[verdict]}
          data-verdict={verdict}
          onClick={() => setHintOpen(true)}
        >
          {content}
        </button>
      </Tooltip>
    </ClickAwayListener>
  )
}

export const GuessBoard: FC<{ guesses: DailyGuessFeedbackDto[] }> = ({ guesses }) => {
  const locale = useLocale()
  const { data: songs } = useSongs()
  const titles = useMemo(() => new Map(songs?.map((song) => [song.id, song.title])), [songs])
  const labels: Record<Clue, string> = {
    genre: m.daily_clue_genre({}, { locale }),
    version: m.daily_clue_version({}, { locale }),
    bpm: m.sheet_details_bpm({}, { locale }),
    level: m.daily_clue_level({}, { locale }),
    artist: m.daily_clue_artist({}, { locale }),
  }

  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {guesses.map((guess, index) => (
        <li key={guess.songId}>
          <MaterialSurface variant="thin" className="flex flex-col gap-2 p-3">
            <span className="flex items-baseline gap-2">
              <span className="text-sm text-fg-2 num">{index + 1}</span>
              <span lang="ja" className="min-w-0 font-semibold break-words">
                {titles.get(guess.songId) ?? guess.songId}
              </span>
            </span>
            <span className="grid grid-cols-5 gap-1">
              {CLUES.map((clue) => (
                <ClueCell key={clue} guess={guess} clue={clue} label={labels[clue]} />
              ))}
            </span>
          </MaterialSurface>
        </li>
      ))}
    </ol>
  )
}