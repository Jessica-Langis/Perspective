// Readers for spreadsheet and word-processor files: both are zip archives of XML.
import { strFromU8, unzipSync } from 'fflate'

const MAX_UNZIPPED = 40 * 1024 * 1024

function unzip(bytes: Uint8Array) {
  let total = 0
  return unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX_UNZIPPED) throw new Error('The file is too large to open safely'); return f.name.endsWith('.xml') || f.name.endsWith('.rels') } })
}
const decode = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()])
const texts = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => decode(m[1]))

/** The first worksheet as CSV text. Hidden sheets, comments and properties are ignored. */
export function xlsxToCsv(bytes: Uint8Array): string {
  const z = unzip(bytes)
  const read = (n: string) => (z[n] ? strFromU8(z[n]) : '')
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1], 't').join(''))
  const styles = read('xl/styles.xml')
  const custom = new Map([...styles.matchAll(/<numFmt [^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [Number(m[1]), m[2]]))
  const xfs = [...(styles.match(/<cellXfs[\s\S]*?<\/cellXfs>/)?.[0] ?? '').matchAll(/<xf [^>]*?numFmtId="(\d+)"/g)].map((m) => Number(m[1]))
  const isDate = (s: number) => { const f = xfs[s]; return (f >= 14 && f <= 22) || /[dy]/i.test((custom.get(f) ?? '').replace(/\[[^\]]*\]|"[^"]*"/g, '')) }
  const workbook = read('xl/workbook.xml')
  const visible = [...workbook.matchAll(/<sheet [^>]*>/g)].map((m) => m[0]).find((s) => !/state="(hidden|veryHidden)"/.test(s))
  const rid = visible?.match(/r:id="([^"]+)"/)?.[1]
  const rel = [...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${rid}"`))
  const target = rel?.match(/Target="\/?(?:xl\/)?([^"]+)"/)?.[1] ?? 'worksheets/sheet1.xml'
  const rows: string[][] = []
  for (const row of read(`xl/${target}`).matchAll(/<row[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const out: string[] = []
    for (const c of (row[1] ?? '').matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const [, attrs, body = ''] = c
      const ref = attrs.match(/r="([A-Z]+)/)?.[1]
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : out.length
      const type = attrs.match(/t="(\w+)"/)?.[1]
      let value = texts(body, 'v')[0] ?? texts(body, 't').join('')
      if (type === 's') value = shared[Number(value)] ?? ''
      else if (!type && value && isDate(Number(attrs.match(/s="(\d+)"/)?.[1] ?? 0))) value = new Date(Math.round((Number(value) - 25569) * 86400000)).toISOString().slice(0, 10)
      else if (!type && /^-?\d+\.\d{3,}/.test(value)) value = Number(value).toFixed(2)
      while (out.length < col) out.push('')
      out[col] = value
    }
    rows.push(out)
  }
  return rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n')
}

export function docxToText(bytes: Uint8Array): string {
  const xml = unzip(bytes)['word/document.xml']
  if (!xml) throw new Error('This is not a Word document')
  return strFromU8(xml).split(/<\/w:p>/).map((p) => texts(p.replace(/<w:tab\/>/g, '<w:t>\t</w:t>'), 'w:t').join('')).join('\n').trim()
}
