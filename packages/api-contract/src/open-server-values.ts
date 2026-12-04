import type { Client } from '@orpc/client'

/**
 * The web and the backend deploy and roll back separately, so a response can carry an enum value this web build has
 * never seen: a newer backend added it (gekichumai/dxrating#699, a new score rule took the import history down).
 * A web client sees every set of string values in a response as open: `OpenServerValues` adds `UnknownServerValue` to
 * each union of two or more string literals in its outputs. `Record<Known, X>[value]` then stops compiling until the
 * code says what an unknown value shows (see `knownServerValue`). The backend keeps validating its outputs against the
 * closed enums, and inputs stay closed: the web only sends what it knows.
 */
declare const unknownServerValue: unique symbol

/**
 * A string the server sent that this build does not know. It is typed as an opaque object, not as a string, so that
 * comparing a value with a known one narrows it away, and so that it can neither index a map of the known values nor
 * pass as one: read it with `knownServerValue`, or show it with `String(value)`.
 */
export type UnknownServerValue = { readonly [unknownServerValue]: 'UnknownServerValue' }

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never

type OpenStrings<S> = [S] extends [never]
  ? never
  : string extends S
    ? S
    : true extends IsUnion<S>
      ? S | UnknownServerValue
      : S

/** Deep enough for every response; it also ends the walk of recursive types such as `z.json()` */
type MaxDepth = 8

type OpenStructure<T, D extends unknown[]> = T extends Blob
  ? T
  : T extends readonly unknown[]
    ? { [K in keyof T]: OpenServerValue<T[K], [...D, unknown]> }
    : T extends object
      ? { [K in keyof T]: OpenServerValue<T[K], [...D, unknown]> }
      : T

/** A response value as a client must read it: each union of string literals in it also admits `UnknownServerValue` */
export type OpenServerValue<T, D extends unknown[] = []> = D['length'] extends MaxDepth
  ? T
  : OpenStrings<Extract<T, string>> | OpenStructure<Exclude<T, string>, D>

/** The values of an open union that this build knows: the keys of a map of them */
export type KnownServerValue<T> = Exclude<T, UnknownServerValue>

/** A typed oRPC client whose outputs are `OpenServerValue`s; inputs and errors are unchanged */
export type OpenServerValues<T> =
  T extends Client<infer UContext, infer UInput, infer UOutput, infer UError>
    ? Client<UContext, UInput, OpenServerValue<UOutput>, UError>
    : { [K in keyof T]: OpenServerValues<T[K]> }

/**
 * Looks a server-sent value up in a map of the values this build knows. Returns undefined for a value a newer backend
 * added, so the caller decides what it shows instead of throwing.
 */
export function knownServerValue<K extends string, V>(
  map: Readonly<Record<K, V>>,
  value: K | UnknownServerValue,
): V | undefined {
  const key = value as K
  return Object.hasOwn(map, key) ? map[key] : undefined
}

/**
 * Whether a server-sent value is one this build knows: one of `known`, or a key of it. Narrows the value; the caller
 * says what an unknown one becomes.
 */
export function isKnownServerValue<K extends string>(
  known: readonly K[] | Readonly<Record<K, unknown>>,
  value: K | UnknownServerValue,
): value is K {
  const key = value as K
  return Array.isArray(known) ? known.includes(key) : Object.hasOwn(known, key)
}