// The tables dxdata-assembly-line publishes into this folder, and a check that no other JSON file keeps a copy of one.
// A hand copy goes stale the next time the producer changes the table (gekichumai/meta#105). A node:test file, so
// `pnpm test:completeness` runs it on every change and in the CI gate.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '../..')

/** Each table the assembly line commits next to dxdata.json, and the keys of its rows. One entry per table. */
const PUBLISHED_TABLES = [
  { file: 'packages/dxdata/dxdata.field-rules.json', keys: ['outputPath', 'sources', 'transforms'] },
]

const sameKeys = (row: unknown, keys: string[]) =>
  typeof row === 'object' &&
  row !== null &&
  !Array.isArray(row) &&
  Object.keys(row).length === keys.length &&
  keys.every((key) => Object.hasOwn(row, key))

/** The published table whose shape `value` has: a non-empty array of rows with exactly its keys. */
const tableShaped = (value: unknown) =>
  Array.isArray(value) && value.length > 0
    ? PUBLISHED_TABLES.find((table) => value.every((row) => sameKeys(row, table.keys)))
    : undefined

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

/** Every published table in `value`, at any depth, with its JSON path. A table's rows are not searched further. */
function tablesIn(value: unknown, at = '$'): { at: string; table: string }[] {
  const table = tableShaped(value)
  if (table) return [{ at, table: table.file }]
  if (Array.isArray(value)) return value.flatMap((item, index) => tablesIn(item, `${at}[${index}]`))
  if (typeof value === 'object' && value !== null)
    return Object.entries(value).flatMap(([key, item]) =>
      tablesIn(item, IDENTIFIER.test(key) ? `${at}.${key}` : `${at}[${JSON.stringify(key)}]`),
    )
  return []
}

/**
 * JSON files that hold a published table anywhere inside them, other than the published files themselves. A manifest
 * with the table under a key, like the producer's dxdata.provenance.json, is a copy too. Untracked files count, so a
 * new copy fails before it is committed.
 */
function handCopies(files: { file: string; text: string }[]) {
  return files.flatMap(({ file, text }) => {
    if (PUBLISHED_TABLES.some((table) => table.file === file)) return []
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return []
    }
    return tablesIn(value).map(({ at, table }) => ({ file, at, table }))
  })
}

const repoJsonFiles = () =>
  execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.json'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => {
      try {
        return [{ file, text: readFileSync(path.join(root, file), 'utf8') }]
      } catch {
        // Deleted in the working tree but still in the index.
        return []
      }
    })

const message = (copies: { file: string; at: string; table: string }[]) =>
  copies
    .map(
      ({ file, at, table }) =>
        `${at === '$' ? file : `${file} (${at})`} is a hand copy of a table the producer publishes. Read ${table} ` +
        'instead: dxdata-assembly-line publishes it in the same commit as dxdata.json, so it never goes stale.',
    )
    .join('\n')

test('every published table has the shape this check looks for', () => {
  for (const table of PUBLISHED_TABLES) {
    const value: unknown = JSON.parse(readFileSync(path.join(root, table.file), 'utf8'))
    assert.equal(
      tableShaped(value)?.file,
      table.file,
      `${table.file} no longer has rows of exactly ${table.keys.join(', ')}. Update its keys in PUBLISHED_TABLES.`,
    )
  }
})

test('no file but the published one holds a published table', () => {
  const copies = handCopies(repoJsonFiles())
  assert.deepEqual(copies, [], message(copies))
})

test('a copy is named at any depth, and other rows are not', () => {
  const rule = { outputPath: 'songs[].title', sources: ['viscum_json'], transforms: [] }
  const copies = handCopies([
    { file: 'apps/admin-api/src/catalog/fixtures/rules.json', text: JSON.stringify([rule]) },
    { file: 'packages/dxdata/dxdata.field-rules.json', text: JSON.stringify([rule]) },
    { file: 'packages/dxdata/fixtures/rules.json', text: JSON.stringify([rule]) },
    { file: 'apps/x/manifest.json', text: JSON.stringify({ schemaVersion: 1, fieldRules: [rule] }) },
    { file: 'apps/x/nested.json', text: JSON.stringify({ publications: [{ 'field rules': [rule] }] }) },
    { file: 'apps/x/extra-key.json', text: JSON.stringify({ fieldRules: [{ ...rule, note: 'synthetic' }] }) },
    { file: 'apps/x/empty.json', text: JSON.stringify({ fieldRules: [] }) },
    { file: 'apps/x/broken.json', text: '[' },
  ])
  const table = 'packages/dxdata/dxdata.field-rules.json'
  assert.deepEqual(copies, [
    { file: 'apps/admin-api/src/catalog/fixtures/rules.json', at: '$', table },
    { file: 'packages/dxdata/fixtures/rules.json', at: '$', table },
    { file: 'apps/x/manifest.json', at: '$.fieldRules', table },
    { file: 'apps/x/nested.json', at: '$.publications[0]["field rules"]', table },
  ])
  assert.match(message(copies), /^apps\/admin-api\/src\/catalog\/fixtures\/rules\.json is a hand copy/)
  assert.match(message(copies), /apps\/x\/manifest\.json \(\$\.fieldRules\) is a hand copy/)
  assert.match(message(copies), /Read packages\/dxdata\/dxdata\.field-rules\.json instead/)
})