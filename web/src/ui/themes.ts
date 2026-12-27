// The six painted themes from Front Porch.
export const THEMES = [
  { id: 'woodland', name: 'Woodland' }, { id: 'botanical', name: 'Botanical' }, { id: 'vintage', name: 'Golden Hour (Vintage)' },
  { id: 'coastal', name: 'Stillwater (Coastal)' }, { id: 'earth-clay', name: 'Earth and Clay' }, { id: 'celestial', name: 'Celestial' },
] as const
export type Look = { theme: string; mode: 'auto' | 'light' | 'dark' }

// Only the choice of look is kept on the device.
export const loadLook = (): Look => { try { return { theme: 'woodland', mode: 'auto', ...JSON.parse(localStorage.getItem('perspective-look') ?? '{}') } } catch { return { theme: 'woodland', mode: 'auto' } } }
export function applyLook(look: Look) {
  const dark = look.mode === 'dark' || (look.mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = look.theme
  document.documentElement.dataset.mode = dark || (look.theme === 'celestial' && look.mode === 'auto') ? 'dark' : 'light'
  try { localStorage.setItem('perspective-look', JSON.stringify(look)) } catch { /* private window */ }
}
