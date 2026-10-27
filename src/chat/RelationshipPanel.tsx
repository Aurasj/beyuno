import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { RelationshipTransport } from './relationship-service'
import { createRelationshipController } from './relationship-controller'
import './relationship.css'
export function RelationshipPanel({ transport, onClosed }: { transport: RelationshipTransport; onClosed: (kind?: 'session' | 'unavailable') => void }) {
 const controller = useMemo(() => createRelationshipController(transport, onClosed), [transport, onClosed])
 const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
 const [confirm, setConfirm] = useState(false)
 useEffect(() => {
  controller.connect(); void controller.refresh()
  const focus = () => { if (document.visibilityState === 'visible') void controller.refresh() }
  window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus)
  return () => { controller.dispose(); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus) }
 }, [controller])
 return <section className="relationship-panel" aria-label="Conversation choice" aria-busy={state.busy}>
  {state.value?.kind === 'connection' ? <>
   <h2>You’re connected</h2><p>You can keep talking here. Photo sharing still needs separate approval from both of you.</p>
   {!confirm ? <button type="button" onClick={() => setConfirm(true)}>End Connection</button> : <div role="group" aria-label="Confirm ending Connection"><p>End this Connection for both of you? You will lose access to this conversation. This cannot be undone here.</p><button type="button" onClick={() => { setConfirm(false); void controller.choose('end') }}>Yes, end Connection</button><button type="button" onClick={() => setConfirm(false)}>Stay connected</button></div>}
  </> : state.value?.kind === 'temporary' ? <>
   <h2>Would you like to keep in touch?</h2><p>Your choice stays private and can change until expiration. Then, two final Keep choices make a permanent Connection. Any other outcome closes this conversation.</p>
   {state.value && <p>Your choice: {state.value.choice === 'keep' ? 'Keep' : state.value.choice === 'let_go' ? 'Let go' : 'Not chosen'}. Nothing becomes permanent before expiration.</p>}
   <button type="button" disabled={state.busy || !state.value || !!state.retry} aria-pressed={state.value?.choice === 'keep'} onClick={() => void controller.choose('keep')}>Keep</button>
   <button type="button" disabled={state.busy || !state.value || !!state.retry} aria-pressed={state.value?.choice === 'let_go'} onClick={() => void controller.choose('let_go')}>Let go</button>
  </> : <h2>Your conversation choice</h2>}
  {state.busy && <p role="status">Checking your conversation choice…</p>}
  {state.error && <p role="alert">Your choice could not be confirmed. No other person’s choice is shown.</p>}
  {!state.busy && (state.retry || state.error) && <><button type="button" onClick={() => void controller.retry()}>{state.retry ? 'Retry same choice' : 'Retry conversation choice'}</button><button type="button" onClick={() => void controller.reload()}>Reload my choice</button></>}
 </section>
}
