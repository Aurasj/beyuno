/* No fetch handler and no content cache. No Supabase SDK, JWTs or credentials. */
const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const validBinding = b => b && Object.keys(b).sort().join(',') === 'enabled,id,session,user' && uuid(b.id) && uuid(b.user) && uuid(b.session) && typeof b.enabled === 'boolean'
let queue = Promise.resolve()
function serial(work) { const result = queue.then(work); queue = result.catch(() => {}); return result }
function database() {
 return new Promise((resolve, reject) => {
  const r = indexedDB.open('beyuno-push-v1', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('device')
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(Error('Device state unavailable'))
 })
}
async function state(change) {
 const db = await database()
 try {
  return await new Promise((resolve, reject) => {
   const tx = db.transaction('device', change ? 'readwrite' : 'readonly'), store = tx.objectStore('device'), request = store.get('state')
   let result
   request.onsuccess = () => { result = request.result || { binding: null, seen: [] }; if (change) { result = change(result); store.put(result, 'state') } }
   tx.oncomplete = () => resolve(result); tx.onabort = tx.onerror = () => reject(Error('Device state unavailable'))
  })
 } finally { db.close() }
}
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('message', event => {
 event.waitUntil(serial(async () => {
  const port = event.ports[0]
  try {
   const client = event.source?.id && await self.clients.get(event.source.id)
   if (!client || new URL(client.url).origin !== self.location.origin || !port) throw Error('Source rejected')
   const { command, binding } = event.data || {}
   let value
   if (command === 'get') value = await state()
   else if (command === 'set' && validBinding(binding)) value = await state(old => ({ binding, seen: old.binding?.id === binding.id ? old.seen : [] }))
   else if (command === 'clear' && uuid(binding)) {
    value = await state()
    if (value.binding?.id === binding) {
     value = await state(() => ({ binding: null, seen: [] }))
     const notifications = await self.registration.getNotifications()
     for (const notification of notifications) notification.close()
    }
   } else throw Error('Command rejected')
   port.postMessage({ ok: true, binding: value.binding })
  } catch { port?.postMessage({ ok: false }) }
 }))
})
self.addEventListener('push', event => {
 event.waitUntil(serial(async () => {
  let payload
  try { payload = event.data.json() } catch { return }
  if (!payload || Object.keys(payload).sort().join(',') !== 'binding,id,v' || payload.v !== 1 || !uuid(payload.id) || !uuid(payload.binding)) return
  const local = await state()
  // Old-account deliveries can already be in the browser's external push queue.
  if (!validBinding(local.binding) || !local.binding.enabled || local.binding.id !== payload.binding || local.seen.includes(payload.id)) return
  await self.registration.showNotification('Beyuno', { body: 'Open Beyuno to check for updates.', icon: '/pwa-192.png', tag: payload.id, data: { id: payload.id, binding: payload.binding } })
  await state(old => ({ ...old, seen: [...old.seen, payload.id].slice(-100) }))
 }))
})
self.addEventListener('notificationclick', event => {
 event.notification.close()
 event.waitUntil(serial(async () => {
  const data = event.notification.data, local = await state()
  if (!uuid(data?.id) || !uuid(data?.binding) || local.binding?.id !== data.binding || !local.binding.enabled) return
  // The opaque delivery ID resolves through an authenticated, authorized RPC.
  const url = new URL('/app/notification/' + data.id, self.location.origin).href
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const client = clients.find(c => new URL(c.url).origin === self.location.origin)
  if (client) { await client.navigate(url); await client.focus() }
  else await self.clients.openWindow(url)
 }))
})
