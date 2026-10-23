// Test-only entry. It imports no app, Supabase client, router or operational code.
import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, IconButton } from '../../src/components/ui/Button'
import { Field } from '../../src/components/ui/Field'
import { Surface } from '../../src/components/ui/Surface'
import { StatusMessage } from '../../src/components/ui/StatusMessage'
import { Sheet } from '../../src/components/ui/Sheet'
import { Wordmark } from '../../src/components/Wordmark'
import '../../src/index.css'

export function Preview() {
  const [open, setOpen] = useState(false), [center, setCenter] = useState(false), [mounted, setMounted] = useState(true)
  const [count, setCount] = useState(0)
  const initialFocus = useRef<HTMLInputElement>(null)
  return <main className="foundation-preview">
    <Wordmark />
    <h1>Dark Calm foundations</h1>
    <Surface as="section" aria-label="Shared controls">
      <div className="foundation-stack">
        <Field label="Email" type="email" hint="Fictional preview only." placeholder="you@example.invalid" />
        <Field label="About" as="textarea" defaultValue="Readable text at every size." />
        <Field label="Preference" as="select" defaultValue="one"><option value="one">One</option><option value="two">Two</option></Field>
        <Field label="Invalid answer" error="Please check this answer." aria-describedby="extra-help" />
        <p id="extra-help">Additional help remains associated with this field.</p>
        <div className="foundation-actions">
          <Button onClick={() => { setMounted(true); setOpen(true) }}>Open sheet</Button>
          <Button variant="secondary" onClick={() => setCenter(true)}>Open dialog</Button>
          <Button variant="ghost" onClick={() => setCount(n => n + 1)}>Count {count}</Button>
          <Button variant="danger">Danger action</Button>
          <Button disabled>Disabled</Button>
          <Button loading>Saving changes</Button>
          <IconButton label="Example icon">+</IconButton>
        </div>
        <StatusMessage>Nothing here connects to the application backend.</StatusMessage>
        <StatusMessage tone="success">Saved successfully.</StatusMessage>
        <StatusMessage tone="danger">A clear, recoverable error.</StatusMessage>
      </div>
    </Surface>
    {mounted && <Sheet open={open} onOpenChange={setOpen} title="Details" description="A presentation-only bottom sheet.">
      <div className="foundation-stack">
        <Field label="Sheet answer" hint="Your draft survives a parent rerender." />
        <p>{'A deliberately long unbroken example: ' + 'example'.repeat(60)}</p>
        <Button variant="secondary" onClick={() => setCount(n => n + 1)}>Rerender {count}</Button>
        <Button variant="secondary" onClick={() => { setOpen(false); setMounted(false) }}>Unmount sheet</Button>
        <Button onClick={() => setOpen(false)}>Done</Button>
        <Button disabled>Unavailable sheet action</Button>
        <Button hidden>Hidden sheet action</Button>
      </div>
    </Sheet>}
    <Sheet open={center} onOpenChange={setCenter} title="Focused dialog" placement="center" initialFocusRef={initialFocus}>
      <form onSubmit={event => { event.preventDefault(); setCount(n => n + 1) }}>
        <Field ref={initialFocus} label="Initial answer" />
        <Button type="submit">Submit preview form</Button>
      </form>
    </Sheet>
  </main>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>)
