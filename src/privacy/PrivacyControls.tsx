import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createPrivacyService } from './privacy-service'
import { prepareDeletionReceipt } from './privacy-receipt'

const service = createPrivacyService(supabase)
export function PrivacyControls() {
  const { user } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [deliberate, setDeliberate] = useState(false)
  const active = useRef(user?.id)
  useEffect(() => { active.current = user?.id; return () => { active.current = undefined } }, [user?.id])
  async function exportData() {
    if (!user || busy) return
    const id = user.id; setBusy(true); setError('')
    try {
      const data = await service.exportData(id)
      if (active.current !== id) return
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const a = document.createElement('a'); a.href = url; a.download = 'beyuno-personal-data.json'; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { if (active.current === id) setError('Export is unavailable. No file was downloaded. The privacy migration may not be installed, or your session needs renewal.') }
    finally { if (active.current === id) setBusy(false) }
  }
  async function remove() {
    if (!user || busy || !deliberate || confirmation !== 'DELETE') return
    const id = user.id; setBusy(true); setError('')
    try {
      // Save before dispatch. A lost response must not discard the status capability.
      const receipt = prepareDeletionReceipt(id)
      await service.requestDeletion(id, password, confirmation, receipt)
      // Local signout can unmount Settings before this continuation. Still show
      // the receipt page after our own logout, but never navigate another user.
      const current = await supabase.auth.getSession()
      if (!current.data.session || current.data.session.user.id === id) window.location.assign('/account-deletion')
    } catch { if (active.current === id) setError('Deletion is not confirmed complete. Check deletion status before retrying. An unavailable privacy backend, unresolved photo operation or failed reauthentication can prevent the request.') }
    finally { setPassword(''); if (active.current === id) setBusy(false) }
  }
  return <section aria-label="Privacy and account deletion">
    <h2>Your data and account</h2>
    <p className="auth-copy">Edit personal information in My Profile and Dating Preferences. Withdraw automatic disclosure in Disclosure settings. Revoke photograph sharing in each conversation. Previously viewed or saved information cannot be recalled.</p>
    <button type="button" className="auth-button" disabled={busy} onClick={() => void exportData()}>Download my personal data</button>
    <p className="auth-hint">JSON includes your profile, preferences, consents and messages you sent. Photo files remain available in your private gallery. Other people’s information and restricted evidence require an individual access review. Controller and request contact details await owner approval; public Beta is blocked.</p>
    <h2>Delete account</h2>
    <p className="auth-copy">This cannot be undone. An accepted request closes application access, stops matching, closes conversations and Connections, and revokes sharing. A server worker must remove profile data and photo files and revoke Auth sessions. Messages, matching history, consent records and moderation evidence remain restricted pending a retention review. A queued request is not completed erasure.</p>
    <label className="auth-label">Current password<input type="password" className="auth-input" autoComplete="current-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)}/></label>
    <label className="auth-label">Type DELETE<input className="auth-input" autoComplete="off" value={confirmation} disabled={busy} onChange={e => setConfirmation(e.target.value)}/></label>
    <label className="auth-copy"><input type="checkbox" checked={deliberate} disabled={busy} onChange={e => setDeliberate(e.target.checked)}/> I understand that access closes immediately after acceptance and full erasure remains pending until verified.</label>
    <button type="button" className="auth-button" disabled={busy || !deliberate || confirmation !== 'DELETE' || !password} onClick={() => void remove()}>Request account deletion</button>
    {error && <p role="alert" className="auth-error">{error}</p>}
    <p><Link to="/account-deletion">Check deletion status</Link> · <Link to="/privacy">Privacy notice</Link></p>
  </section>
}
