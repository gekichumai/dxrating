import { NODE_ELEMENT_NODE } from './client'

const hasNoChildElements = (element: Element) =>
  !Array.from(element.childNodes).some((node) => node.nodeType === NODE_ELEMENT_NODE)

/**
 * The friend code shown on `/maimai-mobile/friend/userFriendCode/`: the one text of digits in a
 * `see_through_block`, or else the one element whose whole text is digits. `null` unless exactly one distinct code
 * is found. Read on the recorded 中国 page (`__fixtures__/pages/friend-code-cn.html`, the markup 日本 shares); no 日本
 * or International friend code page is recorded yet (design §16.4).
 */
export function parseFriendCode(page: Document): string | null {
  const codeOf = (element: Element) => {
    const text = element.textContent?.replace(/\s+/g, '') ?? ''
    return /^\d{8,20}$/.test(text) ? text : null
  }
  const distinct = (elements: Element[]) => [
    ...new Set(elements.map(codeOf).filter((code): code is string => code !== null)),
  ]
  const blocks = distinct(Array.from(page.querySelectorAll('.see_through_block')))
  if (blocks.length === 1) return blocks[0]!
  if (blocks.length > 1) return null
  const leaves = distinct(Array.from(page.querySelectorAll('div, span, p, td')).filter(hasNoChildElements))
  return leaves.length === 1 ? leaves[0]! : null
}