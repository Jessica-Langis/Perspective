// Gives the service worker the list of shell files and a version stamp.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
const files = ['./', 'engine.wasm', 'icon.svg', 'manifest.webmanifest', ...readdirSync('dist/assets').map((f) => `assets/${f}`)]
const version = createHash('sha256').update(files.join() + readFileSync('dist/engine.wasm')).digest('hex').slice(0, 12)
const sw = readFileSync('dist/sw.js', 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files))
writeFileSync('dist/sw.js', sw)
