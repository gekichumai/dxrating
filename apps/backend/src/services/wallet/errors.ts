import { Data } from 'effect'

/** This server can't sign a card: it has no certificate, or one that doesn't work (reported once when it is read) */
export class WalletUnavailable extends Data.TaggedError('WalletUnavailable')<{}> {}