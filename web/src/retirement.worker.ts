// The retirement simulation takes a few seconds, so it runs off the page's thread.
import { engine, loadEngine } from './engine.ts'

self.onmessage = async (e: MessageEvent<{ wasm: string; world: unknown }>) => {
  try {
    await loadEngine(await (await fetch(e.data.wasm)).arrayBuffer())
    self.postMessage({ data: engine('retirement', e.data.world) })
  } catch (error) {
    self.postMessage({ error: (error as Error).message })
  }
}
