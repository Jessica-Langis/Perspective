import { createRoot } from 'react-dom/client'
import { Root } from './Root.tsx'
import './styles.css'

createRoot(document.getElementById('root')!).render(<Root />)
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('sw.js')
