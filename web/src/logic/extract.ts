// Turns a file into text, on this device. PDF and OCR code is loaded only when needed.
import { docxToText, xlsxToCsv } from './files.ts'
import { sensitiveBoxes, type Line } from './redact.ts'

export type Extracted = { text: string; kind: 'sheet' | 'text' | 'image'; pages: HTMLCanvasElement[]; lines: Line[][]; note: string }
const MAX_PAGES = 12

async function ocrWorker() {
  const { createWorker, OEM } = await import('tesseract.js')
  const base = new URL('ocr/', document.baseURI).href
  return createWorker('eng', OEM.LSTM_ONLY, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base.replace(/\/$/, ''), workerBlobURL: false, gzip: true })
}

async function ocr(canvases: HTMLCanvasElement[], progress: (s: string) => void) {
  const worker = await ocrWorker()
  try {
    let text = ''
    const lines: Line[][] = []
    for (const [i, canvas] of canvases.entries()) {
      progress(`Reading page ${i + 1} of ${canvases.length}`)
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true })
      text += data.text + '\n'
      lines.push((data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({ words: l.words.map((w) => ({ text: w.text, box: w.bbox })) })))))
    }
    return { text, lines }
  } finally { await worker.terminate() }
}

const canvas = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: w, height: h })

/** Redrawing an image also drops its EXIF data, including location. */
async function imageCanvas(blob: Blob) {
  const img = await createImageBitmap(blob)
  const scale = Math.min(1, 2400 / Math.max(img.width, img.height))
  const c = canvas(Math.round(img.width * scale), Math.round(img.height * scale))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c
}

async function pdf(bytes: Uint8Array, progress: (s: string) => void): Promise<Extracted> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true })
  const doc = await task.promise
  try {
    const pages: HTMLCanvasElement[] = []
    const lines: Line[][] = []
    let text = ''
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      progress(`Opening page ${n} of ${doc.numPages}`)
      const page = await doc.getPage(n)
      const view = page.getViewport({ scale: 2 })
      const c = canvas(view.width, view.height)
      await page.render({ canvas: c, viewport: view }).promise
      pages.push(c)
      const content = await page.getTextContent()
      const rows = new Map<number, { x: number; word: Line['words'][number] }[]>()
      for (const item of content.items as any[]) {
        if (!item.str?.trim()) continue
        const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5])
        const key = Math.round(y / 6)
        const h = item.height * 2
        ;(rows.get(key) ?? rows.set(key, []).get(key)!).push({ x, word: { text: item.str, box: { x0: x, y0: y - h, x1: x + item.width * 2, y1: y + h * 0.25 } } })
      }
      const sorted = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => ({ words: r.sort((a, b) => a.x - b.x).map((i) => i.word) }))
      lines.push(sorted)
      text += sorted.map((l) => l.words.map((w) => w.text).join('  ')).join('\n') + '\n'
    }
    const note = doc.numPages > MAX_PAGES ? `Only the first ${MAX_PAGES} of ${doc.numPages} pages were read.` : ''
    if (text.replace(/\s/g, '').length > 40) return { text, kind: 'text', pages, lines, note }
    const read = await ocr(pages, progress)
    return { ...read, kind: 'image', pages, note: `Scanned pages were read by character recognition; check the figures. ${note}` }
  } finally { await task.destroy() }
}

export async function extractFile(file: Blob, name: string, progress: (s: string) => void = () => {}): Promise<Extracted> {
  if (file.size > 10 * 1024 * 1024) throw new Error('The file is larger than 10 MB')
  // Some phones hand over a CSV under a name without the ending.
  const ext = /csv|comma-separated/.test(file.type) ? 'csv' : name.toLowerCase().split('.').pop() ?? ''
  const bytes = new Uint8Array(await file.arrayBuffer())
  const base = { pages: [], lines: [], note: '' }
  if (ext === 'csv' || ext === 'txt') return { ...base, text: new TextDecoder().decode(bytes), kind: ext === 'csv' ? 'sheet' : 'text' }
  if (ext === 'xlsx') return { ...base, text: xlsxToCsv(bytes), kind: 'sheet', note: 'Only the first visible sheet was read.' }
  if (ext === 'docx') return { ...base, text: docxToText(bytes), kind: 'text' }
  if (ext === 'pdf') return pdf(bytes, progress)
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
    const c = await imageCanvas(file)
    const read = await ocr([c], progress)
    return { ...read, kind: 'image', pages: [c], note: 'Read by character recognition; check the figures.' }
  }
  throw new Error(ext === 'xls' || ext === 'doc' ? `Old .${ext} files cannot be read here. Save it as .${ext}x, CSV or PDF.` : `.${ext} files are not supported. Use CSV, XLSX, PDF, DOCX, text or a JPG/PNG photo.`)
}

/**
 * A copy safe to upload: images and PDF pages are repainted with the matches
 * blacked out (no hidden text survives); text formats keep only redacted text.
 * Throws rather than falling back to the original.
 */
export async function redactedCopy(x: Extracted, name: string, extra: string[], redactText: (s: string, e: string[]) => string): Promise<File> {
  const stem = redactText(name.replace(/\.\w+$/, ''), extra).replace(/[^\w .-]/g, '_').slice(0, 60) || 'document'
  if (!x.pages.length) {
    const ext = x.kind === 'sheet' ? 'csv' : 'txt'
    return new File([redactText(x.text, extra)], `${stem}-redacted.${ext}`, { type: x.kind === 'sheet' ? 'text/csv' : 'text/plain' })
  }
  if (!x.lines.some((p) => p.length)) throw new Error('No readable text was found, so it cannot be checked. Cover the private details by hand and upload it as it is.')
  const gap = 12
  const out = canvas(Math.max(...x.pages.map((p) => p.width)), x.pages.reduce((n, p) => n + p.height + gap, 0))
  const g = out.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, out.width, out.height)
  let top = 0
  x.pages.forEach((page, i) => {
    g.drawImage(page, 0, top)
    g.fillStyle = '#000'
    for (const b of sensitiveBoxes(x.lines[i] ?? [], extra)) g.fillRect(b.x0 - 3, top + b.y0 - 3, b.x1 - b.x0 + 6, b.y1 - b.y0 + 6)
    top += page.height + gap
  })
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error('The redacted copy could not be made; nothing was uploaded.')
  return new File([blob], `${stem}-redacted.jpg`, { type: 'image/jpeg' })
}
