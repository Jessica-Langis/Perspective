// Finds identifiers that should never be stored. Detection is a safety net, not
// a guarantee: the preview is there for the owner to check.
const luhn = (d: string) => { let s = 0; for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9 } s += n } return s % 10 === 0 }

const PATTERNS: [string, RegExp, ((m: string) => boolean)?][] = [
  ['Social Security number', /\b\d{3}[- ]\d{2}[- ]\d{4}\b/g],
  ['Masked Social Security number', /[X*•]{3}-[X*•]{2}-\d{4}/gi],
  ['Card number', /\b(?:\d[ -]?){13,19}\b/g, (m) => { const d = m.replace(/\D/g, ''); return d.length >= 13 && d.length <= 19 && luhn(d) }],
  ['Employer or taxpayer ID', /\b\d{2}-\d{7}\b/g],
  ['Account, routing or ID number', /(?<=\b(?:account|acct|routing|aba|member|policy|loan|employee|emp|taxpayer|license|passport)\b[ \t]*(?:number|no\.?|num|#|id)?[ \t]*[:#]?[ \t]*)(?=[A-Z0-9-]*\d{4})[A-Z0-9-]{5,}/gi],
  ['Long number', /\b\d{9,}\b/g],
]

export function findSensitive(text: string) {
  const found: { start: number; end: number; kind: string }[] = []
  for (const [kind, re, check] of PATTERNS) for (const m of text.matchAll(re)) {
    const start = m.index!, end = start + m[0].trimEnd().length
    if (check && !check(m[0])) continue
    if (!found.some((f) => start < f.end && end > f.start)) found.push({ start, end, kind })
  }
  return found.sort((a, b) => a.start - b.start)
}

export function redactText(text: string, extra: string[] = []) {
  let out = text
  for (const f of findSensitive(out).reverse()) out = out.slice(0, f.start) + '[removed]' + out.slice(f.end)
  for (const term of extra) if (term.trim().length > 2) out = out.split(term).join('[removed]')
  return out
}

export type Word = { text: string; box: { x0: number; y0: number; x1: number; y1: number } }
export type Line = { words: Word[] }

/** Boxes, in image pixels, to paint over every sensitive match or household term. */
export function sensitiveBoxes(lines: Line[], extra: string[] = []) {
  const boxes: Word['box'][] = []
  for (const line of lines) {
    let text = ''
    const spans = line.words.map((w) => { const start = text.length; text += w.text + ' '; return { start, end: start + w.text.length, box: w.box } })
    const hits = findSensitive(text)
    for (const term of extra) { const i = term.trim().length > 2 ? text.toLowerCase().indexOf(term.toLowerCase()) : -1; if (i >= 0) hits.push({ start: i, end: i + term.length, kind: 'Household term' }) }
    for (const h of hits) for (const s of spans) if (s.start < h.end && s.end > h.start) boxes.push(s.box)
  }
  return boxes
}
