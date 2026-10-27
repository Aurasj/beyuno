// Test-only presentation entry. Every daily read/write below is an in-memory fake.
import { useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { AppShell } from '../../src/components/AppShell'
import { TodayContent } from '../../src/pages/TodayPage'
import { dailyCopy, readDailyStatus } from '../../src/daily/daily-service'
import type { DailyState, DailyStatus } from '../../src/daily/daily-service'
import '../../src/index.css'

export function Preview() {
  const service = useMemo(() => {
    const params = new URLSearchParams(location.search)
    const requested = params.get('state') as DailyState
    const state = Object.hasOwn(dailyCopy, requested) ? requested : 'scheduled'
    const model: { current: DailyStatus; transport: string | null; uncertain: boolean; release: (() => void) | null; reads: number } = { current: readDailyStatus({ state, enabled: !['paused', 'disabled'].includes(state) && !params.has('paused'), revision: 7,
      next_round: '2030-02-01', round_date: '2026-10-26', publication_enabled: params.has('publication'),
      conversation_id: state === 'matched' ? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' : null }), transport: params.get('transport'), uncertain: params.has('uncertain'), release: null, reads: 0 }
    const writes: { enabled: boolean; revision: number; requestId: string }[] = []
    Object.assign(window, { todayPreview: { writes, reads: () => model.reads, recover: () => { model.transport = null }, release: () => model.release?.() } })
    return {
      async load(signal?: AbortSignal) {
        model.reads++
        if (model.transport === 'error') throw Error('private authorization detail')
        if (model.transport === 'loading') await new Promise<void>((_resolve, reject) => { signal?.addEventListener('abort', () => reject(Error('cancelled')), { once: true }) })
        return readDailyStatus({ ...model.current })
      },
      async change(enabled: boolean, revision: number, requestId: string) {
        if (revision !== model.current.revision) throw Error('revision_changed')
        writes.push({ enabled, revision, requestId })
        if (params.has('pending')) await new Promise<void>(resolve => { model.release = resolve })
        model.current = readDailyStatus({ ...model.current, enabled, revision: revision + 1, state: model.current.conversation_id ? 'matched' : enabled ? 'scheduled' : 'paused' })
        if (model.uncertain) { model.uncertain = false; throw Error('response_lost') }
      },
      async resolveMatch() { throw Error('Not used in this preview') },
    }
  }, [])
  return <TodayContent userId="offline-preview-only" previewService={service} />
}
const router = createBrowserRouter([{ path: '/app/today', element: <AppShell><Preview /></AppShell> }])
createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />)
