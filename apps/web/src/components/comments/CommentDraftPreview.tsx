import { ParaglideMessage } from '@inlang/paraglide-js-react'
import clsx from 'clsx'
import type { FC } from 'react'
import { useLocale } from '@/i18n/LocaleProvider'
import { m } from '@/paraglide/messages'
import { CommentBody } from './CommentBody'
import { hasRichFormatting } from './commentMarkdown'

/**
 * Under a comment field: a line saying which formatting works, and, once the draft uses any, how it will read. A
 * draft of plain text gets no preview: it would only repeat the field.
 */
export const CommentDraftPreview: FC<{ draft: string; className?: string }> = ({ draft, className }) => {
  const locale = useLocale()

  return (
    <div className={clsx('flex flex-col gap-2', className)}>
      <p className="m-0 text-xs leading-relaxed text-fg-2">
        <ParaglideMessage
          message={m.sheet_comments_formattingHint}
          inputs={{}}
          options={{ locale }}
          // Each example stays on one line: a break inside `![image](…)` reads as two things
          markup={{ code: ({ children }) => <code className="whitespace-nowrap font-mono">{children}</code> }}
        />
      </p>
      {hasRichFormatting(draft) && (
        <div className="glass-inset flex flex-col gap-1 px-3 py-2" data-attr="comment-preview">
          <span className="text-xs font-semibold text-fg-2">{m.sheet_comments_preview({}, { locale })}</span>
          <CommentBody content={draft} className="text-sm text-fg-1" />
        </div>
      )}
    </div>
  )
}