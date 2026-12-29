// Fails the build if anything that looks private is about to be published.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
const dist = join(decodeURIComponent(root), 'dist')
const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg'])
const RULES = [
  ['the invented sample household (development only)', /Cedar Health|invented sample data/],
  ['an email address', /[a-z0-9._%+-]+@(gmail|outlook|hotmail|yahoo|icloud|proton|protonmail)\.[a-z]{2,}/i],
  ['a Google API key', /(?<![A-Za-z0-9+/_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9+/_-])/],
  ['an OAuth client secret', /GOCSPX-[0-9A-Za-z_-]{20,}/],
  ['an access token', /ya29\.[0-9A-Za-z_-]{20,}/],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a spreadsheet or Drive link', /docs\.google\.com\/spreadsheets\/d\/[\w-]{20,}|drive\.google\.com\/(drive\/folders|file\/d)\/[\w-]{20,}/],
]
let failed = false, count = 0
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) { walk(path); continue }
    if (/\.(csv|xlsx|pdf|docx|map)$/i.test(name)) { console.error(`Unexpected file in the public build: ${path}`); failed = true }
    if (!TEXT.has(extname(name))) continue
    count++
    const text = readFileSync(path, 'utf8')
    for (const [what, re] of RULES) if (re.test(text)) { console.error(`${path} contains ${what}`); failed = true }
  }
}
walk(dist)
if (failed) process.exit(1)
console.log(`Public build check passed (${count} text files).`)
