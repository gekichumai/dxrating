import type { Client } from '@orpc/client'
import { describe, expect, expectTypeOf, it } from 'vite-plus/test'
import {
  isKnownServerValue,
  knownServerValue,
  type KnownServerValue,
  type OpenServerValue,
  type OpenServerValues,
  type UnknownServerValue,
} from '../open-server-values.ts'

/** What a newer backend may send: a value this build has never seen */
const newer = (value: string) => value as unknown as UnknownServerValue

describe('OpenServerValue', () => {
  it('opens every union of string literals in a response, however deep', () => {
    type Response = {
      status: 'running' | 'done'
      jobs: { trigger: 'user' | 'auto' | null }[]
      nested: { deeper: { rule: 'R1' | 'R2' } }
    }
    expectTypeOf<OpenServerValue<Response>['status']>().toEqualTypeOf<'running' | 'done' | UnknownServerValue>()
    expectTypeOf<OpenServerValue<Response>['jobs'][number]['trigger']>().toEqualTypeOf<
      'user' | 'auto' | UnknownServerValue | null
    >()
    expectTypeOf<OpenServerValue<Response>['nested']['deeper']['rule']>().toEqualTypeOf<
      'R1' | 'R2' | UnknownServerValue
    >()
  })

  it('keeps single literals (discriminants), plain strings and other values', () => {
    type Response = { op: 'set'; name: string; count: number; ok: boolean; at: string | null }
    expectTypeOf<OpenServerValue<Response>>().toEqualTypeOf<Response>()
  })

  it('makes an unknown value unfit to index a map of the known ones, and comparing narrows it away', () => {
    const labels: Record<'user' | 'auto', string> = { user: 'You', auto: 'Auto' }
    const trigger = 'user' as OpenServerValue<'user' | 'auto'>
    // @ts-expect-error an unknown trigger cannot index the map: say what it shows instead
    void labels[trigger]
    if (trigger === 'user') expectTypeOf(trigger).toEqualTypeOf<'user'>()
    expectTypeOf<KnownServerValue<typeof trigger>>().toEqualTypeOf<'user' | 'auto'>()
  })

  it('opens the outputs of a client, not its inputs', () => {
    type Procedure = Client<object, { region: 'jp' | 'intl' }, { region: 'jp' | 'intl' }, Error>
    type Opened = OpenServerValues<{ saves: { get: Procedure } }>
    expectTypeOf<Parameters<Opened['saves']['get']>[0]>().toEqualTypeOf<{ region: 'jp' | 'intl' }>()
    expectTypeOf<Awaited<ReturnType<Opened['saves']['get']>>['region']>().toEqualTypeOf<
      'jp' | 'intl' | UnknownServerValue
    >()
  })
})

describe('knownServerValue', () => {
  const MESSAGES = { user: 'You', auto: 'Auto' }

  it('looks up a known value and answers undefined for one a newer backend added', () => {
    expect(knownServerValue(MESSAGES, 'auto')).toBe('Auto')
    expect(knownServerValue(MESSAGES, newer('scheduled'))).toBeUndefined()
    expect(knownServerValue(MESSAGES, newer('toString'))).toBeUndefined()
  })

  it('tells known values from unknown ones, by list or by map', () => {
    expect(isKnownServerValue(['jp', 'intl'] as const, 'jp')).toBe(true)
    expect(isKnownServerValue(['jp', 'intl'] as const, newer('kr'))).toBe(false)
    expect(isKnownServerValue(MESSAGES, newer('constructor'))).toBe(false)
  })
})