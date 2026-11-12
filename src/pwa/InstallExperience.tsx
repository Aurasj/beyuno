import { useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Download } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Sheet } from '../components/ui/Sheet'
import './install.css'

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
const dismissalKey = 'beyuno-install-dismissed-until'
const week = 7 * 24 * 60 * 60 * 1000
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const appleDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
function postpone() { try { localStorage.setItem(dismissalKey, String(Date.now() + week)) } catch { /* Session ref still prevents interruption. */ } }

export function InstallExperience() {
  const { pathname } = useLocation()
  const [installed, setInstalled] = useState(standalone)
  const [native, setNative] = useState<InstallPrompt | null>(null)
  const [open, setOpen] = useState(false)
  const [previousPath, setPreviousPath] = useState(pathname)
  if (previousPath !== pathname) { setPreviousPath(pathname); setOpen(false) }
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const shown = useRef(false)
  const apple = appleDevice()
  const safePage = pathname === '/' || pathname === '/app/today'
  useEffect(() => {
    const display = window.matchMedia('(display-mode: standalone)')
    const changed = () => { if (standalone()) { setInstalled(true); setOpen(false) } }
    const ready = (event: Event) => { event.preventDefault(); setNative(event as InstallPrompt) }
    const completed = () => { setInstalled(true); setOpen(false); setNative(null); postpone() }
    window.addEventListener('beforeinstallprompt', ready)
    window.addEventListener('appinstalled', completed)
    display.addEventListener('change', changed)
    return () => { window.removeEventListener('beforeinstallprompt', ready); window.removeEventListener('appinstalled', completed); display.removeEventListener('change', changed) }
  }, [])
  useEffect(() => {
    if (installed || !safePage || !(native || apple) || shown.current) return
    try { if (Number(localStorage.getItem(dismissalKey)) > Date.now()) return } catch { /* No persistent storage required. */ }
    const timer = window.setTimeout(() => {
      // An install suggestion must never interrupt a form, another dialog or a hidden tab.
      if (document.visibilityState !== 'visible' || document.querySelector('dialog[open]') || document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')) return
      shown.current = true; postpone(); setOpen(true)
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [installed, safePage, pathname, native, apple])
  function close() { shown.current = true; postpone(); setOpen(false); setMessage('') }
  async function install() {
    if (!native) { setOpen(true); return }
    const event = native
    setBusy(true); setNative(null); postpone(); shown.current = true
    try {
      await event.prompt()
      const choice = await event.userChoice
      // appinstalled or display-mode, rather than acceptance alone, confirms installation.
      setOpen(false)
      setMessage(choice.outcome === 'accepted' ? 'Follow your browser’s installation steps.' : 'You can install Beyuno whenever you’re ready.')
    } catch { setMessage('Use your browser menu to install Beyuno, or try again when installation is available.'); setOpen(true) }
    finally { setBusy(false) }
  }
  if (installed) return null
  return <>
    <aside className="pwa-install-bar" aria-label="Beyuno installation">
      <Button variant="ghost" onClick={() => { setMessage(''); void install() }} disabled={busy}><Download size={18} aria-hidden="true" /> Install Beyuno</Button>
      {message && !open && <span role="status">{message}</span>}
    </aside>
    <Sheet open={open} onOpenChange={value => { if (!value) close() }} title="Install Beyuno" description="A little closer, whenever you’re ready.">
      <p>Keep Beyuno on your Home Screen for easy access. Installation is optional; you can keep using the website.</p>
      {native ? <Button onClick={() => void install()} loading={busy}>Install Beyuno</Button> : apple ? <ol>
        <li>Open Beyuno in Safari on your iPhone or iPad.</li>
        <li>Tap the Share button. You may find it inside the browser’s menu.</li>
        <li>Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>. If offered, leave <strong>Open as Web App</strong> on.</li>
        <li>Open Beyuno from its new Home Screen icon.</li>
      </ol> : <p>Open your browser’s menu and choose <strong>Install Beyuno</strong>, <strong>Install app</strong> or <strong>Add to Home Screen</strong>. If no installation option appears, keep using Beyuno here or open it in a compatible browser.</p>}
      {message && <p role="status">{message}</p>}
      <Button variant="ghost" onClick={close}>Not now</Button>
    </Sheet>
  </>
}

export function InstallLayout() { return <><InstallExperience /><Outlet /></> }
