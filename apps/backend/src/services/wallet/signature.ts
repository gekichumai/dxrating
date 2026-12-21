import { createHash, sign } from 'node:crypto'
import {
  Attribute,
  CertificateChoices,
  CertificateSet,
  CMSVersion,
  ContentInfo,
  DigestAlgorithmIdentifier,
  DigestAlgorithmIdentifiers,
  EncapsulatedContentInfo,
  id_contentType,
  id_data,
  id_messageDigest,
  id_signedData,
  id_signingTime,
  IssuerAndSerialNumber,
  SignatureAlgorithmIdentifier,
  SignedData,
  SignerIdentifier,
  SignerInfo,
  SignerInfos,
  SigningTime,
} from '@peculiar/asn1-cms'
import { AsnConvert, AsnObjectIdentifierConverter, AsnSerializer, OctetString } from '@peculiar/asn1-schema'
import type { PassSigningIdentity } from './certificate'

const ID_SHA256 = '2.16.840.1.101.3.4.2.1'
const ID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1'
const DER_NULL = new Uint8Array([0x05, 0x00]).buffer
const DER_SET = 0x31

const derLength = (length: number): number[] => {
  if (length < 0x80) return [length]
  const bytes: number[] = []
  for (let rest = length; rest > 0; rest >>>= 8) bytes.unshift(rest & 0xff)
  return [0x80 | bytes.length, ...bytes]
}

/**
 * The detached PKCS #7 signature of a pass's `manifest.json`, the archive's `signature` file. Wallet requires the
 * signing time as a signed attribute, and the intermediate certificate beside the signer's.
 */
export function signManifest(manifest: Uint8Array, identity: PassSigningIdentity, signedAt: Date): Buffer {
  const { tbsCertificate } = identity.certificate
  const sha256 = () => new DigestAlgorithmIdentifier({ algorithm: ID_SHA256, parameters: DER_NULL })

  // DER orders the members of a SET by their encoding, and the signature covers that encoding
  const signedAttributes = [
    new Attribute({
      attrType: id_contentType,
      attrValues: [AsnSerializer.serialize(AsnObjectIdentifierConverter.toASN(id_data))],
    }),
    new Attribute({
      attrType: id_signingTime,
      attrValues: [AsnConvert.serialize(new SigningTime({ utcTime: signedAt }))],
    }),
    new Attribute({
      attrType: id_messageDigest,
      attrValues: [AsnConvert.serialize(new OctetString(createHash('sha256').update(manifest).digest()))],
    }),
  ]
    .map((attribute) => ({ attribute, der: Buffer.from(AsnConvert.serialize(attribute)) }))
    .sort((left, right) => Buffer.compare(left.der, right.der))
  const body = Buffer.concat(signedAttributes.map(({ der }) => der))
  const signature = sign(
    'sha256',
    Buffer.concat([Buffer.from([DER_SET, ...derLength(body.length)]), body]),
    identity.privateKey,
  )

  const signedData = new SignedData({
    version: CMSVersion.v1,
    digestAlgorithms: new DigestAlgorithmIdentifiers([sha256()]),
    encapContentInfo: new EncapsulatedContentInfo({ eContentType: id_data }),
    certificates: new CertificateSet(
      [identity.certificate, identity.intermediate].map((certificate) => new CertificateChoices({ certificate })),
    ),
    signerInfos: new SignerInfos([
      new SignerInfo({
        version: CMSVersion.v1,
        sid: new SignerIdentifier({
          issuerAndSerialNumber: new IssuerAndSerialNumber({
            issuer: tbsCertificate.issuer,
            serialNumber: tbsCertificate.serialNumber,
          }),
        }),
        digestAlgorithm: sha256(),
        signedAttrs: signedAttributes.map(({ attribute }) => attribute),
        signatureAlgorithm: new SignatureAlgorithmIdentifier({ algorithm: ID_RSA_ENCRYPTION, parameters: DER_NULL }),
        signature: new OctetString(signature),
      }),
    ]),
  })
  return Buffer.from(
    AsnConvert.serialize(new ContentInfo({ contentType: id_signedData, content: AsnConvert.serialize(signedData) })),
  )
}