import { VersionEnum } from '@gekichumai/dxdata'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { VersionMultiSelect, VersionPicker } from '../VersionPicker'
import { parseSheetFilterLink, sheetFilterLinkSearch } from '@/components/sheet/sheetFilterLink'

const AVAILABLE = [
  VersionEnum.FiNALE,
  VersionEnum.MiLK,
  VersionEnum.MiLKPLUS,
  VersionEnum.PRiSM,
  VersionEnum.PRiSMPLUS,
  VersionEnum.CiRCLE,
  VersionEnum.CiRCLEPLUS,
  VersionEnum.MAGiCAL,
]

function Filter({ initial }: { initial: VersionEnum[] }) {
  const [value, setValue] = useState<VersionEnum[]>(initial)
  return (
    <>
      <output data-testid="value">{value.join('|')}</output>
      <VersionMultiSelect
        available={AVAILABLE}
        value={value}
        onChange={setValue}
        label="Version"
        allLabel="All versions"
      />
    </>
  )
}

const openFilter = () => fireEvent.click(screen.getByRole('button', { name: /^Version:/ }))

describe('VersionPicker', () => {
  afterEach(cleanup)

  it('marks every chosen version and applies the draft only when closed', async () => {
    render(<Filter initial={[VersionEnum.PRiSM, VersionEnum.CiRCLEPLUS]} />)
    expect(screen.getByRole('button', { name: 'Version: CiRCLE PLUS, PRiSM' })).toBeTruthy()
    openFilter()

    const prism = await screen.findByRole('option', { name: 'PRiSM' })
    expect(prism.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('option', { name: 'PRiSM PLUS' }).getAttribute('aria-selected')).toBe('false')
    expect(screen.getByRole('listbox', { name: 'Version' }).getAttribute('aria-multiselectable')).toBe('true')

    fireEvent.click(screen.getByRole('option', { name: 'PRiSM PLUS' }))
    expect(screen.getByRole('option', { name: 'PRiSM PLUS' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('value').textContent).toBe('PRiSM|CiRCLE PLUS')

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByTestId('value').textContent).toBe('PRiSM|CiRCLE PLUS|PRiSM PLUS')
  })

  it('selects all and clears', async () => {
    render(<Filter initial={[VersionEnum.MAGiCAL]} />)
    openFilter()
    fireEvent.click(await screen.findByRole('button', { name: 'Select all' }))
    expect(screen.getAllByRole('option', { selected: true, hidden: true })).toHaveLength(AVAILABLE.length)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryAllByRole('option', { selected: true, hidden: true })).toHaveLength(0)
    fireEvent.click(screen.getByRole('option', { name: 'CiRCLE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByTestId('value').textContent).toBe('CiRCLE')
  })

  it('lists both eras on one timeline, newest first, and focuses the selection', async () => {
    render(<Filter initial={[VersionEnum.MiLK]} />)
    openFilter()
    const milk = await screen.findByRole('option', { name: 'MiLK' })
    expect(screen.queryByRole('tab')).toBeNull()
    const order = screen.getAllByRole('option').map((option) => option.querySelector('[translate=no]')?.textContent)
    expect(order).toEqual(['MAGiCAL', 'CiRCLE PLUS', 'CiRCLE', 'PRiSM PLUS', 'PRiSM', 'FiNALE', 'MiLK PLUS', 'MiLK'])
    expect(screen.getByRole('group', { name: /DX/ })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: /Classic/ })).getByRole('option', { name: 'MiLK' })).toBe(milk)
    await waitFor(() => expect(document.activeElement).toBe(milk))
  })

  it('marks the newest version and moves one version older or newer with the arrow keys', async () => {
    let picked: string | null = null
    render(
      <VersionPicker
        open
        onClose={() => {}}
        title="Choose"
        options={AVAILABLE.slice(3).map((version) => ({
          key: version,
          version,
          selected: version === VersionEnum.CiRCLE,
        }))}
        onPick={(option) => {
          picked = option.key
        }}
      />,
    )
    const circle = await screen.findByRole('option', { name: 'CiRCLE' })
    expect(circle.getAttribute('aria-selected')).toBe('true')
    // Single choice: a single list, not multiselectable, with one tab stop
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBeNull()
    expect(circle.tabIndex).toBe(0)
    expect(screen.getByRole('option', { name: 'MAGiCAL', description: 'Newest Sep 2026' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'CiRCLE', description: 'Sep 2025' })).toBe(circle)

    circle.focus()
    // Down is one step older, up one step newer
    fireEvent.keyDown(circle, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'PRiSM PLUS' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'CiRCLE PLUS' }))
    fireEvent.click(document.activeElement!)
    expect(picked).toBe(VersionEnum.CiRCLEPLUS)
  })

  it("preselects a filter link's versions (the daily hint links) on the timeline", async () => {
    // The versions survive the link's round trip through their slugs
    const preset = parseSheetFilterLink(sheetFilterLinkSearch({ versions: [VersionEnum.MiLKPLUS, VersionEnum.CiRCLE] }))
    render(<Filter initial={preset!.versions!} />)
    expect(screen.getByRole('button', { name: 'Version: CiRCLE, MiLK PLUS' })).toBeTruthy()
    openFilter()

    const options = await screen.findAllByRole('option')
    const selected = options.filter((option) => option.getAttribute('aria-selected') === 'true')
    expect(selected).toEqual([
      screen.getByRole('option', { name: 'CiRCLE' }),
      screen.getByRole('option', { name: 'MiLK PLUS' }),
    ])
  })
})