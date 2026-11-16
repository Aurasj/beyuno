import { useEffect, useRef, useState } from 'react'
import type { GalleryRequest, GalleryStatus, PhotoService } from './photo-service'
import type { UploadProgress, UploadRecovery } from './photo-ingress-client'
import './photo.css'
function releasePreviews(ref: { current: Record<number, string> }) {
  for (const url of Object.values(ref.current)) URL.revokeObjectURL(url)
  ref.current = {}
}
function invalidate(epoch: { current: number }, controller: { current: AbortController | null }) {
  ++epoch.current; controller.current?.abort()
}

export function PhotoManager({ service }: { service: PhotoService }) {
  const [status, setStatus] = useState<GalleryStatus | null>(null)
  const [urls, setUrls] = useState<Record<number, string>>({})
  const [files, setFiles] = useState<Record<number, File | undefined>>({})
  const [busy, setBusy] = useState(false), [error, setError] = useState(false), [unavailable, setUnavailable] = useState(false), [message, setMessage] = useState('')
  const previews = useRef<Record<number, string>>({}), epoch = useRef(0), pending = useRef(false), alive = useRef(true), unavailableRef = useRef(false)
  const retry = useRef<GalleryRequest | null>(null), controller = useRef<AbortController | null>(null)
  const [inputVersion, setInputVersion] = useState(0)
  const [upload, setUpload] = useState<UploadRecovery | null>(null), [progress, setProgress] = useState<UploadProgress | null>(null)
  function clear() { releasePreviews(previews); setUrls({}) }
  async function load() {
    const generation = ++epoch.current
    controller.current?.abort(); const request = new AbortController(); controller.current = request
    clear(); setStatus(null); setError(false); setUnavailable(false); unavailableRef.current = false
    const timer = setTimeout(() => request.abort(), 20000)
    try {
      const result = await service.gallery(request.signal)
      const recovery = await service.inspectUpload?.(request.signal) ?? null
      if (epoch.current !== generation) return
      setUpload(recovery)
      const next: Record<number, string> = {}
      for (const item of result.blobs) next[item.slot] = URL.createObjectURL(item.blob)
      previews.current = next; setUrls(next); setStatus(result.status)
    } catch (cause) { if (epoch.current === generation) { clear(); setStatus(null); unavailableRef.current = cause instanceof Error && cause.message === 'PHOTO_FEATURE_UNAVAILABLE'; setUnavailable(unavailableRef.current); setError(!unavailableRef.current) } }
    finally { clearTimeout(timer) }
  }
  useEffect(() => {
    alive.current = true; void load()
    const focus = () => { if (!pending.current && !unavailableRef.current) void load() }
    window.addEventListener('focus', focus)
    return () => { alive.current = false; invalidate(epoch, controller); releasePreviews(previews); window.removeEventListener('focus', focus) }
    // The authenticated parent keeps service identity stable and keys by account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service])
  async function change(action?: GalleryRequest['action'], slot?: number, order?: number[]) {
    if (pending.current || (!retry.current && (!status || !action))) return
    const operation = retry.current ?? { id: crypto.randomUUID(), revision: status!.revision, action: action!, slot, order, file: slot ? files[slot] : undefined }
    retry.current = operation; pending.current = true; setBusy(true); setError(false); clear()
    setMessage(operation.action === 'add' || operation.action === 'replace' ? 'Processing and saving your photo…' : 'Updating your private gallery…')
    const generation = ++epoch.current
    controller.current?.abort(); const request = new AbortController(); controller.current = request
    const timer = setTimeout(() => request.abort(), 55000)
    try {
      await service.change(operation, request.signal, p => { if (generation === epoch.current) setProgress(p) })
      if (generation !== epoch.current) return
      retry.current = null; setFiles({}); setInputVersion(v => v + 1); setMessage('Your private gallery is saved.')
      await load()
    } catch (cause) { if (generation === epoch.current) { clear(); setStatus(null); unavailableRef.current = cause instanceof Error && cause.message === 'PHOTO_FEATURE_UNAVAILABLE'; setUnavailable(unavailableRef.current); setError(!unavailableRef.current) } }
    finally { clearTimeout(timer); pending.current = false; if (alive.current) { setBusy(false); setProgress(null) } }
  }
  async function recover(cancel = false) {
    if (pending.current || !upload) return
    pending.current = true; setBusy(true); setError(false); clear()
    const generation = ++epoch.current, request = new AbortController(); controller.current?.abort(); controller.current = request
    const timer = setTimeout(() => request.abort(), 55000)
    try {
      if (cancel) await service.cancelUpload?.(request.signal)
      else await service.resumeUpload?.(files[upload.slot], request.signal, p => { if (generation === epoch.current) setProgress(p) })
      if (generation !== epoch.current) return
      retry.current = null; setFiles({}); setInputVersion(v => v + 1); await load()
    } catch (cause) { if (generation === epoch.current) {
      if (cause instanceof Error && cause.message === 'PHOTO_FEATURE_UNAVAILABLE') { clear(); setStatus(null); unavailableRef.current = true; setUnavailable(true); setError(false) }
      else { setError(true); setMessage('The upload or cleanup is not confirmed. Keep this request and check its status again.') }
    } }
    finally { clearTimeout(timer); pending.current = false; if (alive.current) { setBusy(false); setProgress(null) } }
  }
  const ordered = status?.photos.map(p => p.slot) ?? []
  const slots = [...ordered, ...[1, 2, 3].filter(slot => !ordered.includes(slot))]
  function move(slot: number, offset: number) {
    const order = [...ordered], index = order.indexOf(slot), other = index + offset
    if (other < 0 || other >= order.length) return
    ;[order[index], order[other]] = [order[other], order[index]]
    void change('reorder', undefined, order)
  }
  const disabled = busy || !!retry.current || !!upload || !status || status.cleanup_pending
  return <section className="profile-section private-photo" aria-labelledby="private-photo-heading" aria-busy={busy}>
    <h2 id="private-photo-heading">Your private photos</h2>
    <p lang="en" className="auth-hint">Private photo sharing requires separate approval from both people in a conversation. Photos are optional.</p>
    {unavailable && <p role="status" className="auth-hint">Private photos are temporarily unavailable in this beta. You can complete your profile and use matching without photos.</p>}
    {!status && !error && !unavailable && !busy && <p role="status">Checking your private gallery…</p>}
    {status && <p className="auth-hint">{status.photos.length} of 3 photos saved.{!status.photos.length && ' No photos saved yet.'}</p>}
    {error && <p className="auth-error" role="alert">We couldn’t confirm your gallery or upload. All previews have been hidden. Check your session and connection, then retry or reload.</p>}
    {status?.cleanup_pending && <p role="status">Photo cleanup is pending. Reload after the service has recovered.</p>}
    {busy && <><progress aria-label="Updating your private gallery" {...(progress?.stage === 'uploading' ? { max: progress.total, value: progress.confirmed } : {})} /><p role="status">{progress?.stage === 'uploading' ? `${progress.confirmed.toLocaleString()} of ${progress.total.toLocaleString()} original bytes confirmed.` : 'Checking or processing your photo…'}</p>{service.cancelUpload && <button type="button" className="profile-secondary" onClick={() => { controller.current?.abort(); setMessage('Stopped waiting. The server outcome is not yet confirmed; resume or check this same request.') }}>Stop waiting</button>}</>}
    {upload && !busy && <div role="status"><p>Upload {upload.state}. Temporary cleanup: {upload.cleanup}. {upload.needsFile && 'Choose the same original in its slot to resume, or cancel this upload.'} Cleanup status does not prove physical erasure.</p><div className="profile-actions"><button className="profile-secondary" type="button" onClick={() => void recover()}>Resume same upload</button><button className="profile-secondary" type="button" onClick={() => void recover(true)}>Cancel upload</button></div></div>}
    {!unavailable && <div className="private-photo-grid">{slots.map(slot => {
      const photo = status?.photos.find(p => p.slot === slot), index = ordered.indexOf(slot)
      return <section className="private-photo-slot" key={slot} aria-label={`Photo slot ${slot}`}>
        <h3>Photo {slot}{photo?.primary ? <span className="private-photo-primary">Primary</span> : null}</h3>
        <div className="private-photo-frame">{urls[slot] ? <img className="private-photo-preview" src={urls[slot]} alt={`Your private photo ${slot}`} /> : <span className="auth-hint">{photo ? 'Preview hidden' : 'Available slot'}</span>}</div>
        <label className="auth-label" htmlFor={`private-photo-${slot}`}>Choose a photo for slot {slot} (JPEG, PNG or WebP, up to 5 MB)</label>
        <input key={inputVersion} id={`private-photo-${slot}`} type="file" accept="image/jpeg,image/png,image/webp" disabled={upload?.slot === slot && upload.needsFile ? busy : disabled} onChange={event => {
          const file = event.target.files?.[0]; setMessage(''); setError(false)
          if (file && (!file.size || file.size > 5_000_000)) { setFiles(v => ({ ...v, [slot]: undefined })); setError(true); event.target.value = '' }
          else setFiles(v => ({ ...v, [slot]: file }))
        }} />
        <div className="profile-actions">
          <button className="profile-secondary" type="button" disabled={disabled || !files[slot]} onClick={() => void change(photo ? 'replace' : 'add', slot)}>{photo ? 'Replace' : 'Add'} photo {slot}</button>
          {photo && <>
            <button className="profile-secondary" type="button" disabled={disabled} onClick={() => void change('remove', slot)}>Remove photo {slot}</button>
            <button className="profile-secondary" type="button" disabled={disabled || photo.primary} onClick={() => void change('primary', slot)}>Set photo {slot} as primary</button>
            <button className="profile-secondary" type="button" disabled={disabled || index === 0} onClick={() => move(slot, -1)}>Move photo {slot} earlier</button>
            <button className="profile-secondary" type="button" disabled={disabled || index === ordered.length - 1} onClick={() => move(slot, 1)}>Move photo {slot} later</button>
          </>}
        </div>
      </section>
    })}</div>}
    {!unavailable && <div className="profile-actions">
      {retry.current && !busy && !upload && <button className="profile-secondary" type="button" onClick={() => void change()}>Retry same request</button>}
      <button className="profile-secondary" type="button" disabled={busy} onClick={() => { retry.current = null; setFiles({}); setInputVersion(v => v + 1); setMessage(''); void load() }}>Reload gallery</button>
    </div>}
    <p className="auth-hint" role="status">{message}</p>
  </section>
}
