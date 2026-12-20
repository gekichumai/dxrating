import toast from 'react-hot-toast'
import { m } from '@/paraglide/messages'

const REASONS = ['rate_limited', 'duplicate', 'too_many_links', 'flagged'] as const
type CommentRejectionReason = (typeof REASONS)[number]

/** The reason the backend's spam guard turned a comment away (apps/backend/src/services/comments/spam-guard.ts) */
export const commentRejectionReason = (error: unknown): CommentRejectionReason | null => {
  const reason = (error as { data?: { reason?: unknown } } | null)?.data?.reason
  return REASONS.includes(reason as CommentRejectionReason) ? (reason as CommentRejectionReason) : null
}

/**
 * Tells the writer why their comment was not posted, keeping the draft. Returns false for any other error, which the
 * caller rethrows.
 */
export const explainCommentRejection = (error: unknown, locale: string): boolean => {
  const reason = commentRejectionReason(error)
  if (!reason) return false
  const options = { locale } as Parameters<typeof m.sheet_comments_rejected_flagged>[1]
  const message = {
    rate_limited: m.sheet_comments_rejected_rateLimited,
    duplicate: m.sheet_comments_rejected_duplicate,
    too_many_links: m.sheet_comments_rejected_tooManyLinks,
    flagged: m.sheet_comments_rejected_flagged,
  }[reason]({}, options)
  toast.error(message)
  return true
}