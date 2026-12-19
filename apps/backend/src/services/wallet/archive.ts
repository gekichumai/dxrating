import { createHash } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import type { PassSigningIdentity } from './certificate'
import { signManifest } from './signature'

/** The files of a pass by their path in the archive (`pass.json`, `icon@2x.png`, `ja.lproj/pass.strings`) */
export type PassFiles = Readonly<Record<string, Uint8Array>>

/** A signed `.pkpass`: the files, a manifest of their SHA-1 digests (the format's fixed choice) and its signature */
export function packPass(files: PassFiles, identity: PassSigningIdentity, signedAt: Date): Uint8Array {
  const manifest = strToU8(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(files).map(([path, data]) => [path, createHash('sha1').update(data).digest('hex')]),
      ),
    ),
  )
  return zipSync(
    { ...files, 'manifest.json': manifest, signature: signManifest(manifest, identity, signedAt) },
    { mtime: signedAt },
  )
}