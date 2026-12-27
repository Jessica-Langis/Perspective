// The Rust calculation engine, compiled to WebAssembly.
type Exports = { memory: WebAssembly.Memory; last_panic(): bigint; alloc(n: number): number; dealloc(p: number, n: number): void; call(p: number, n: number): bigint }
let wasm: Exports | null = null
let module: WebAssembly.Module

export async function loadEngine(source?: BufferSource) {
  if (wasm) return
  const bytes = source ?? (await (await fetch('engine.wasm')).arrayBuffer())
  module = await WebAssembly.compile(bytes)
  start()
}

const start = () => { wasm = new WebAssembly.Instance(module, {}).exports as unknown as Exports }
const read = (packed: bigint) => new TextDecoder().decode(new Uint8Array(wasm!.memory.buffer, Number(packed >> 32n), Number(packed & 0xffffffffn)))

export function engine<T = any>(op: string, data: unknown): T {
  if (!wasm) throw new Error('The calculation engine is not loaded')
  const input = new TextEncoder().encode(JSON.stringify({ op, data }))
  const ptr = wasm.alloc(input.length)
  new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input)
  let packed: bigint
  try {
    packed = wasm.call(ptr, input.length)
  } catch {
    const why = read(wasm.last_panic())
    start() // a stopped instance cannot be reused
    throw new Error(`The calculation could not finish${why ? `: ${why}` : ''}`)
  }
  const text = read(packed)
  wasm.dealloc(Number(packed >> 32n), Number(packed & 0xffffffffn))
  const result = JSON.parse(text)
  if (result.error) throw new Error(result.error)
  return result.ok as T
}
