// Isolated browser fixture. All operations affect in-memory demo data only.
import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { ChatWindow } from '../../src/chat/ChatWindow'
import { PeerPhotoPanel } from '../../src/chat/PeerPhotoPanel'
import { createDemoTransport } from '../../src/chat/demo/demo-transport'
import type { ChatTransport } from '../../src/chat/chat-contract'
import { ConnectionsPage } from '../../src/pages/ConnectionsPage'
import { AppShell } from '../../src/components/AppShell'
import { AuthLayout } from '../../src/components/AuthLayout'
import { AuthContext } from '../../src/auth/useAuth'
import type { AuthState } from '../../src/auth/auth-store'
import '../../src/index.css'

const params = new URLSearchParams(location.search)
// Instrument only this isolated preview; never replace these APIs in production.
const nativeCreate = URL.createObjectURL.bind(URL), nativeRevoke = URL.revokeObjectURL.bind(URL)
const trace = () => (window as unknown as { chatDesign?: { created: string[]; revoked: string[] } }).chatDesign
URL.createObjectURL = blob => { const url = nativeCreate(blob); trace()?.created.push(url); return url }
URL.revokeObjectURL = url => { trace()?.revoked.push(url); nativeRevoke(url) }
export function ChatPreview() {
  const [generation, setGeneration] = useState(0)
  const transport = useMemo(() => {
    const demo = createDemoTransport(params.has('permanent') ? 'permanent' : 'active', generation, params.has('locked') ? 'level-0' : 'history')
    const model = { approved: false, peer: false, revision: 0, photoReads: 0, galleryReads: 0, aborts: 0, holdPhoto: false, holdDecision: false,
      holdGallery: false, galleryRelease: null as (() => void) | null, failPhoto: false,
      photoRelease: null as (() => void) | null, decisionRelease: null as (() => void) | null, watch: null as (() => void) | null }
    const decisions: unknown[] = [], photoChoices: unknown[] = [], incoming = new Set<string>(), created: string[] = [], revoked: string[] = []
    const receipts = new Map<string, string>()
    const result: ChatTransport = { ...demo.transport,
      watch: changed => { model.watch = () => changed(); return () => { model.watch = null } },
      async list(...args) { const page = await demo.transport.list(...args); return { ...page, messages: page.messages.map(m => incoming.has(m.id) ? { ...m, sender: 'other' as const } : m) } },
      relationship: {
        state: signal => demo.transport.relationship!.state(signal),
        async act(intent, signal) { decisions.push(intent); if (model.holdDecision) await new Promise<void>(resolve => { model.decisionRelease = resolve }); return demo.transport.relationship!.act(intent, signal) },
      },
      photos: {
        async state(signal) { if (signal.aborted) throw Error('cancelled'); model.photoReads++; return { eligible: true, approved: model.approved, access: model.approved && model.peer, revision: model.revision, version: 'a'.repeat(64) } },
        async choose(choice, signal) {
          photoChoices.push(choice); const aborted = () => { model.aborts++ }
          signal.addEventListener('abort', aborted, { once: true })
          try {
            if (model.holdPhoto) await new Promise<void>(resolve => { model.photoRelease = resolve })
            if (signal.aborted) throw Error('cancelled')
            if (receipts.has(choice.id)) { if (receipts.get(choice.id) !== JSON.stringify(choice)) throw Error('changed_intent') }
            else { if (choice.revision !== model.revision) throw Error('revision_conflict'); model.approved = choice.approve; model.revision++; receipts.set(choice.id, JSON.stringify(choice)) }
            if (model.failPhoto) { model.failPhoto = false; throw Error('acknowledgment_lost') }
          } finally { signal.removeEventListener('abort', aborted) }
        },
        async gallery(signal) { if (signal.aborted || !model.approved || !model.peer) throw Error('not_authorized'); model.galleryReads++
          if (model.holdGallery) await new Promise<void>(resolve => { model.galleryRelease = resolve })
          const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6xQAAAAASUVORK5CYII='), c => c.charCodeAt(0))
          return [{ blob: new Blob([bytes], { type: 'image/png' }), primary: true }]
        },
      },
    }
    Object.assign(window, { chatDesign: {
      decisions, photoChoices, created, revoked, model,
      switchAccount: () => setGeneration(n => n + 1),
      holdDecision: () => { model.holdDecision = true }, releaseDecision: () => { model.holdDecision = false; model.decisionRelease?.() },
      holdPhoto: () => { model.holdPhoto = true; model.photoRelease = null }, releasePhoto: () => { model.holdPhoto = false; model.photoRelease?.() },
      losePhotoAcknowledgment: () => { model.failPhoto = true },
      holdGallery: () => { model.holdGallery = true; model.galleryRelease = null }, releaseGallery: () => { model.holdGallery = false; model.galleryRelease?.() },
      peerApprove: () => { model.peer = true }, peerWithdraw: () => { model.peer = false; window.dispatchEvent(new Event('focus')) },
      revoke: () => { demo.loseAccess(); model.watch?.() },
      network: () => { demo.failNextRead(); model.watch?.() },
      incoming: async () => { const receipt = await demo.transport.send('Incoming synthetic message', crypto.randomUUID(), new AbortController().signal); incoming.add(receipt.id); model.watch?.() },
    } })
    return result
  }, [generation])
  return <AuthLayout variant="chat">{params.has('photosOnly') ? <PeerPhotoPanel key={generation} transport={transport.photos!}/> : <ChatWindow key={generation} transport={transport} demo />}</AuthLayout>
}
export function ListPreview() {
  const [id, setId] = useState('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  Object.assign(window, { listDesign: { switchAccount: () => setId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') } })
  const session = { user: { id }, access_token: 'offline-preview' } as AuthState['session']
  return <AuthContext.Provider value={{ session, user: session!.user, isLoading: false, error: null, callbackError: null, recovery: 'none', isResetting: false, passwordUpdated: false, isAuthenticated: true, signOut: async () => true, resetPassword: async () => ({ error: 'not_used' }), finishRecovery: async () => true }}><AppShell><ConnectionsPage /></AppShell></AuthContext.Provider>
}
const router = createBrowserRouter([{ path: '/app/chat/:conversationId', element: <ChatPreview /> }, { path: '/app/connections', element: <ListPreview /> }])
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />)
