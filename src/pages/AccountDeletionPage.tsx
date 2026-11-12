import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { Button } from '../components/ui/Button'
import { supabase } from '../lib/supabase'
import { readDeletionReceipt } from '../privacy/privacy-receipt'
import { createPrivacyService, type DeletionStatus } from '../privacy/privacy-service'

export function AccountDeletionPage() {
  const [status, setStatus] = useState<DeletionStatus | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function check() {
    setBusy(true); setError(''); setStatus(null)
    try { setStatus(await createPrivacyService(supabase).status(readDeletionReceipt())) }
    catch { setError('The status could not be confirmed. Keep this tab and receipt. Do not assume deletion completed or automatically repeat the request.') }
    finally { setBusy(false) }
  }
  return <AuthLayout variant="entry"><h1>Account deletion status</h1>
    <p className="auth-copy">Your private status receipt stays in this browser tab. It is never placed in a link, export or log. Keep this tab until your request has been resolved. No automatic recovery or cleanup runs here.</p>
    <Button className="mt-6" loading={busy} onClick={() => void check()}>Check status</Button>
    {status && <p className="auth-copy" role="status">{status.state === 'unknown' ? 'No accepted request was found for this receipt. This does not prove a failed request had no effect.' : status.managed_operational_processing_complete ? 'Application photo deletion and managed Auth/profile processing are complete. Historical data retention review remains pending. Physical erasure is not independently verified and full account erasure is not complete.' : status.application_photo_deletion_complete ? 'Application photo deletion is complete. Auth, profile and retained data processing remain pending. Physical erasure is not independently verified and full account erasure is not complete.' : status.state === 'queued' ? 'Application access closed. Photo, Auth and profile erasure is pending server verification.' : 'Operational erasure verified. Historical data retention review is still pending. Full erasure is not complete.'}</p>}
    {error && <p className="auth-error" role="alert">{error}</p>}
    <p className="auth-copy">Controller identity and a request contact are not yet approved. Public Beta cannot open until there is a working way to handle access, erasure, correction, objection and restriction requests, including lost receipts.</p>
    <Link to="/privacy">Privacy notice</Link>
  </AuthLayout>
}
