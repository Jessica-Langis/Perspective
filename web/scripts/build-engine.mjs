import { execSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

// Keep the builder's own folder names (which include the user name) out of the binary.
const flags = ['-C', 'link-args=-zstack-size=8388608', `--remap-path-prefix=${homedir()}=~`, `--remap-path-prefix=${resolve('..')}=.`]
execSync('cargo build --release --target wasm32-unknown-unknown -p facade', { cwd: '../engine', stdio: 'inherit', env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') } })
mkdirSync('public', { recursive: true })
const built = '../engine/target/wasm32-unknown-unknown/release/facade.wasm'
if (readFileSync(built).includes(Buffer.from(homedir()))) throw new Error('The engine still contains local folder names')
copyFileSync(built, 'public/engine.wasm')
