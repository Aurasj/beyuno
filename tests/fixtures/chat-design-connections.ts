// Test-only list adapter: no Supabase, SQL, credentials or network.
export function createRelationshipService(_client: unknown, userId: string) {
  return { async list(cursor: string | null, signal: AbortSignal) {
    const mode = new URLSearchParams(location.search).get('list')
    if (mode === 'loading') await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true }))
    await new Promise(resolve => setTimeout(resolve, 30))
    if (signal.aborted || mode === 'error') throw Error('private list failure')
    if (mode === 'empty') return { conversations: [], next_cursor: null }
    const suffix = userId.startsWith('b') ? '9' : cursor ? '3' : '1'
    const id = '00000000-0000-4000-8000-' + suffix.padStart(12, '0')
    return { conversations: [{ conversation_id: id }], next_cursor: cursor ? null : id }
  } }
}
