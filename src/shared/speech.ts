// Turns Lilith's Markdown reply into something pleasant to hear.

export function toSpeech(markdown: string): string {
  let text = markdown
  // Code blocks (closed, or still streaming) are shown, not read.
  text = text.replace(/```[\s\S]*?(```|$)/g, ' ')
  text = text.replace(/`([^`]+)`/g, '$1')
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  text = text.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1')
  text = text.replace(/https?:\/\/\S+/g, 'a link')
  text = text.replace(/^\s*#{1,6}\s+/gm, '')
  text = text.replace(/^\s*[-*]\s+/gm, '')
  text = text.replace(/^\s*(\d+)\.\s+/gm, '$1. ')
  text = text.replace(/(\*\*|__|\*|_)(\S[^*_]*?)\1/g, '$2')
  text = text.replace(/\|/g, ', ')
  text = text.replace(/[ \t]+/g, ' ')
  return text
}

/**
 * Splits the complete sentences off a (possibly still streaming) text.
 * Returns them and how many characters they used; the rest is not finished yet.
 */
export function completeSentences(text: string, minLength = 12): { sentences: string[]; consumed: number } {
  const sentences: string[] = []
  const boundary = /[.!?…]+["'”’)\]]*(?=\s)|\n+/g
  let start = 0
  let m: RegExpExecArray | null
  while ((m = boundary.exec(text))) {
    const end = m.index + m[0].length
    const sentence = text.slice(start, end).trim()
    // Very short fragments ("Hi.") stay glued to the next sentence for smoother speech.
    if (sentence.length < minLength && !m[0].includes('\n')) continue
    if (sentence) sentences.push(sentence)
    start = end
  }
  return { sentences, consumed: start }
}
