import type { VersionEnum } from '@gekichumai/dxdata'
import clsx from 'clsx'
import type { FC, ReactNode } from 'react'
import { segmentedItem, segmentedTrack } from '@/components/completion/TableChrome'
import { useLocale } from '@/i18n/LocaleProvider'
import type { PlainMessage } from '@/i18n/message'
import { m } from '@/paraglide/messages'
import { VERSION_ERAS, type VersionEra, type VersionPair } from './versionEras'

export const ERA_LABELS = { dx: m.versions_era_dx, classic: m.versions_era_classic } satisfies Record<
  VersionEra,
  PlainMessage
>
export const ERA_RANGES = {
  dx: m.versions_era_dxRange,
  classic: m.versions_era_classicRange,
} satisfies Record<VersionEra, PlainMessage>

/**
 * Versions in rows of two: the base version on the left and its PLUS on the right, with an empty cell where a version
 * has no PLUS. Pass a column count class (e.g. `lg:grid-cols-2`) to put several rows side by side on wide screens.
 */
export const VersionPairGrid: FC<{
  pairs: VersionPair[]
  renderVersion: (version: VersionEnum) => ReactNode
  /** The rows are layout only, inside a list of their own (a listbox of options) */
  presentational?: boolean
  className?: string
}> = ({ pairs, renderVersion, presentational, className }) => (
  <ul role={presentational ? 'none' : undefined} className={clsx('m-0 p-0 list-none grid gap-2', className)}>
    {pairs.map((pair) => (
      <li key={pair.key} role={presentational ? 'none' : undefined} className="grid grid-cols-2 gap-1.5">
        {pair.base ? renderVersion(pair.base) : <span aria-hidden />}
        {pair.plus ? renderVersion(pair.plus) : <span aria-hidden />}
      </li>
    ))}
  </ul>
)
/**
 * Both eras on the page at once, でらっくす first, each under its own heading: nothing is hidden behind a switch, so
 * every version is visible and in the server HTML. `jumpNav` adds in-page anchor links to the two sections.
 */
export const VersionEraSections: FC<{
  /** Prefix for the section anchors, e.g. `era` gives `#era-dx` and `#era-classic` */
  idPrefix: string
  headingLevel?: 'h2' | 'h3'
  jumpNav?: boolean
  className?: string
  children: (era: VersionEra) => ReactNode
}> = ({ idPrefix, headingLevel: Heading = 'h2', jumpNav, className, children }) => {
  const locale = useLocale()

  return (
    // Era sections are T2 (36px apart) on the index. Nested under "Other versions" they are T3: twice the rhythm
    // above each (as in RatingExplainer), once below, so each heading groups with its own grid
    <div
      className={clsx(
        Heading === 'h2' ? 'page-stack' : 'flex w-full flex-col gap-[calc(var(--rhythm-1)*2)]',
        className,
      )}
    >
      {jumpNav && (
        <nav aria-label={m.versions_era_label({}, { locale })} className={`${segmentedTrack} self-start`}>
          {VERSION_ERAS.map((era) => (
            <a key={era} href={`#${idPrefix}-${era}`} className={clsx(segmentedItem(false), 'gap-1.5')}>
              <span>{ERA_LABELS[era]({}, { locale })}</span>
              <span className="text-xs num text-fg-2">{ERA_RANGES[era]({}, { locale })}</span>
            </a>
          ))}
        </nav>
      )}
      {VERSION_ERAS.map((era) => (
        <section
          key={era}
          id={`${idPrefix}-${era}`}
          aria-labelledby={`${idPrefix}-${era}-heading`}
          className="section-stack scroll-mt-2"
        >
          <Heading
            id={`${idPrefix}-${era}-heading`}
            className={clsx('m-0 flex items-baseline gap-2', Heading === 'h2' ? 'section-title' : 'item-title')}
          >
            <span>{ERA_LABELS[era]({}, { locale })}</span>
            <span className="text-sm font-normal text-fg-2 num">{ERA_RANGES[era]({}, { locale })}</span>
          </Heading>
          {children(era)}
        </section>
      ))}
    </div>
  )
}