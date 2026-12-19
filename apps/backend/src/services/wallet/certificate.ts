import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto'
import { AsnConvert } from '@peculiar/asn1-schema'
import { Certificate } from '@peculiar/asn1-x509'

/**
 * The Pass Type ID certificate that signs Wallet passes, from the secrets in `config.walletPass`. The pass type and
 * team identifiers a pass must state are read from the certificate, so they can't disagree with it.
 */

export interface WalletPassSettings {
  /** Base64 of a PEM file: the certificate, and optionally its intermediate (Apple's G4 one is built in) */
  readonly certificateBase64: string
  /** Base64 of a PEM file: the RSA private key, without a passphrase */
  readonly privateKeyBase64: string
}

export interface PassSigningIdentity {
  readonly passTypeIdentifier: string
  readonly teamIdentifier: string
  readonly privateKey: KeyObject
  readonly certificate: Certificate
  readonly intermediate: Certificate
  readonly notBefore: Date
  /** When the first of the two certificates expires */
  readonly notAfter: Date
}

/** Why the configured certificate can't sign. The message never quotes the secrets. */
export class WalletCertificateError extends Error {
  override readonly name = 'WalletCertificateError'
}

/**
 * Apple Worldwide Developer Relations Certification Authority G4, which issues Pass Type ID certificates. Public, from
 * https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer, valid until 2030-12-10.
 */
export const APPLE_WWDR_G4_PEM = `-----BEGIN CERTIFICATE-----
MIIEVTCCAz2gAwIBAgIUE9x3lVJx5T3GMujM/+Uh88zFztIwDQYJKoZIhvcNAQEL
BQAwYjELMAkGA1UEBhMCVVMxEzARBgNVBAoTCkFwcGxlIEluYy4xJjAkBgNVBAsT
HUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRYwFAYDVQQDEw1BcHBsZSBS
b290IENBMB4XDTIwMTIxNjE5MzYwNFoXDTMwMTIxMDAwMDAwMFowdTFEMEIGA1UE
Aww7QXBwbGUgV29ybGR3aWRlIERldmVsb3BlciBSZWxhdGlvbnMgQ2VydGlmaWNh
dGlvbiBBdXRob3JpdHkxCzAJBgNVBAsMAkc0MRMwEQYDVQQKDApBcHBsZSBJbmMu
MQswCQYDVQQGEwJVUzCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBANAf
eKp6JzKwRl/nF3bYoJ0OKY6tPTKlxGs3yeRBkWq3eXFdDDQEYHX3rkOPR8SGHgjo
v9Y5Ui8eZ/xx8YJtPH4GUnadLLzVQ+mxtLxAOnhRXVGhJeG+bJGdayFZGEHVD41t
QSo5SiHgkJ9OE0/QjJoyuNdqkh4laqQyziIZhQVg3AJK8lrrd3kCfcCXVGySjnYB
5kaP5eYq+6KwrRitbTOFOCOL6oqW7Z+uZk+jDEAnbZXQYojZQykn/e2kv1MukBVl
PNkuYmQzHWxq3Y4hqqRfFcYw7V/mjDaSlLfcOQIA+2SM1AyB8j/VNJeHdSbCb64D
YyEMe9QbsWLFApy9/a8CAwEAAaOB7zCB7DASBgNVHRMBAf8ECDAGAQH/AgEAMB8G
A1UdIwQYMBaAFCvQaUeUdgn+9GuNLkCm90dNfwheMEQGCCsGAQUFBwEBBDgwNjA0
BggrBgEFBQcwAYYoaHR0cDovL29jc3AuYXBwbGUuY29tL29jc3AwMy1hcHBsZXJv
b3RjYTAuBgNVHR8EJzAlMCOgIaAfhh1odHRwOi8vY3JsLmFwcGxlLmNvbS9yb290
LmNybDAdBgNVHQ4EFgQUW9n6HeeaGgujmXYiUIY+kchbd6gwDgYDVR0PAQH/BAQD
AgEGMBAGCiqGSIb3Y2QGAgEEAgUAMA0GCSqGSIb3DQEBCwUAA4IBAQA/Vj2e5bbD
eeZFIGi9v3OLLBKeAuOugCKMBB7DUshwgKj7zqew1UJEggOCTwb8O0kU+9h0UoWv
p50h5wESA5/NQFjQAde/MoMrU1goPO6cn1R2PWQnxn6NHThNLa6B5rmluJyJlPef
x4elUWY0GzlxOSTjh2fvpbFoe4zuPfeutnvi0v/fYcZqdUmVIkSoBPyUuAsuORFJ
EtHlgepZAE9bPFo22noicwkJac3AfOriJP6YRLj477JxPxpd1F1+M02cHSS+APCQ
A1iZQT0xWmJArzmoUUOSqwSonMJNsUvSq3xKX+udO7xPiEAGE/+QF4oIRynoYpgp
pU8RBWk6z/Kf
-----END CERTIFICATE-----`

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g
const SUBJECT_USER_ID = '0.9.2342.19200300.100.1.1'
const SUBJECT_ORGANIZATIONAL_UNIT = '2.5.4.11'

const decodePem = (base64: string) => Buffer.from(base64, 'base64').toString('utf8')

const subjectValue = (certificate: Certificate, type: string): string | undefined => {
  for (const name of certificate.tbsCertificate.subject) {
    for (const attribute of name) if (attribute.type === type) return attribute.value.toString()
  }
  return undefined
}

const parseCertificates = (pem: string) => {
  try {
    return (pem.match(PEM_CERTIFICATE) ?? []).map((block) => new X509Certificate(block))
  } catch {
    throw new WalletCertificateError('WALLET_PASS_CERTIFICATE_B64 holds a certificate that cannot be read')
  }
}

const parsePrivateKey = (pem: string) => {
  try {
    return createPrivateKey(pem)
  } catch {
    throw new WalletCertificateError(
      'WALLET_PASS_PRIVATE_KEY_B64 is not the base64 of a PEM private key without a passphrase',
    )
  }
}

const toAsn = (certificate: X509Certificate) => AsnConvert.parse(certificate.raw, Certificate)

export function readSigningIdentity(settings: WalletPassSettings): PassSigningIdentity {
  const privateKey = parsePrivateKey(decodePem(settings.privateKeyBase64))
  if (privateKey.asymmetricKeyType !== 'rsa') throw new WalletCertificateError('The pass signing key is not an RSA key')

  const certificates = parseCertificates(decodePem(settings.certificateBase64))
  const leaf = certificates.find((certificate) => certificate.checkPrivateKey(privateKey))
  if (!leaf) throw new WalletCertificateError('No certificate in WALLET_PASS_CERTIFICATE_B64 matches the private key')
  const intermediate = [...certificates, new X509Certificate(APPLE_WWDR_G4_PEM)].find(
    (candidate) => candidate !== leaf && leaf.checkIssued(candidate) && leaf.verify(candidate.publicKey),
  )
  if (!intermediate) {
    throw new WalletCertificateError(
      "The pass certificate was not issued by Apple's G4 intermediate: add its intermediate to WALLET_PASS_CERTIFICATE_B64",
    )
  }

  const certificate = toAsn(leaf)
  const passTypeIdentifier = subjectValue(certificate, SUBJECT_USER_ID)
  const teamIdentifier = subjectValue(certificate, SUBJECT_ORGANIZATIONAL_UNIT)
  if (!passTypeIdentifier?.startsWith('pass.') || !teamIdentifier) {
    throw new WalletCertificateError('The certificate is not a Pass Type ID certificate')
  }
  return {
    passTypeIdentifier,
    teamIdentifier,
    privateKey,
    certificate,
    intermediate: toAsn(intermediate),
    notBefore: new Date(leaf.validFrom),
    notAfter: new Date(Math.min(Date.parse(leaf.validTo), Date.parse(intermediate.validTo))),
  }
}