import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'

/**
 * A throwaway Pass Type ID certificate chain, made by the openssl command line for one test run: a root, an
 * intermediate in the place of Apple's, and the pass certificate. No Apple certificate is involved, and the keys are
 * deleted with the temporary directory.
 */
export interface TestPassCertificates {
  /** `WALLET_PASS_CERTIFICATE_B64`: the pass certificate and its intermediate */
  readonly certificateBase64: string
  /** The pass certificate without its intermediate */
  readonly leafOnlyBase64: string
  /** `WALLET_PASS_PRIVATE_KEY_B64` */
  readonly privateKeyBase64: string
  readonly rootPem: string
}

export const TEST_PASS_TYPE_ID = 'pass.net.dxrating.test'
export const TEST_TEAM_ID = 'TESTTEAM01'

export function inTemporaryDirectory<A>(run: (directory: string) => A): A {
  const directory = mkdtempSync(path.join(tmpdir(), 'dxrating-wallet-'))
  try {
    return run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

export const openssl = (directory: string, ...args: string[]) =>
  execFileSync('openssl', args, { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] })

export function createTestPassCertificates({
  days = 365,
  userId = TEST_PASS_TYPE_ID,
}: { days?: number; userId?: string } = {}): TestPassCertificates {
  return inTemporaryDirectory((directory) => {
    const read = (file: string) => readFileSync(path.join(directory, file), 'utf8')
    writeFileSync(path.join(directory, 'ca.ext'), 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n')
    writeFileSync(
      path.join(directory, 'leaf.ext'),
      'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n',
    )
    const issue = (name: string, subject: string, issuer: string | null, extensions: string, validDays: number) => {
      openssl(
        directory,
        ...['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', subject],
        ...['-keyout', `${name}.key`, '-out', `${name}.csr`],
      )
      openssl(
        directory,
        ...['x509', '-req', '-sha256', '-in', `${name}.csr`, '-out', `${name}.pem`, '-days', String(validDays)],
        ...['-set_serial', String(1000 + name.length), '-extfile', extensions],
        ...(issuer ? ['-CA', `${issuer}.pem`, '-CAkey', `${issuer}.key`] : ['-signkey', `${name}.key`]),
      )
    }
    issue('root', '/CN=DXRating Test Root', null, 'ca.ext', 3650)
    issue('middle', '/CN=DXRating Test Intermediate', 'root', 'ca.ext', 3650)
    issue(
      'leaf',
      `/UID=${userId}/CN=Pass Type ID: ${userId}/OU=${TEST_TEAM_ID}/O=DXRating Test`,
      ...(['middle', 'leaf.ext', days] as const),
    )

    const base64 = (text: string) => Buffer.from(text).toString('base64')
    return {
      certificateBase64: base64(read('leaf.pem') + read('middle.pem')),
      leafOnlyBase64: base64(read('leaf.pem')),
      privateKeyBase64: base64(read('leaf.key')),
      rootPem: read('root.pem'),
    }
  })
}