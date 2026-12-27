// OCR runtime and language model are served from this site: nothing is fetched elsewhere at run time.
import { copyFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
const out = 'public/ocr'
mkdirSync(out, { recursive: true })
copyFileSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/worker.min.js`)
for (const f of readdirSync('node_modules/tesseract.js-core')) {
  if (/-lstm\.wasm(\.js)?$/.test(f)) copyFileSync(`node_modules/tesseract.js-core/${f}`, `${out}/${f}`)
}
copyFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${out}/eng.traineddata.gz`)
if (!existsSync('public/engine.wasm')) await import('./build-engine.mjs')
