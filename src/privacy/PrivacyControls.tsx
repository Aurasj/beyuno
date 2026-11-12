import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createPrivacyService } from './privacy-service'
import { prepareDeletionReceipt } from './privacy-receipt'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { Surface } from '../components/ui/Surface'
import '../styles/account-design.css'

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
    } catch { if (active.current === id) setError('Export is unavailable. No file was downloaded. Check your session and the privacy service availability.') }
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
    } catch { if (active.current === id) setError('Deletion is not confirmed as complete. Check status before repeating the request. Service availability, unresolved photo operations or failed reauthentication can prevent the request.') }
    finally { setPassword(''); if (active.current === id) setBusy(false) }
  }
  return <section className="account-design privacy-design" aria-label="Privacy and account deletion">
    <Surface as="section" className="account-section">
    <h2>Export your data</h2><p><Link to="/privacy?lang=ro" lang="ro">Informații despre date și ștergere în română</Link></p>
    <p className="auth-copy">Edit personal information in My Profile and Dating Preferences. Withdraw automatic disclosure in Disclosure settings. Revoke photograph sharing in each conversation. Previously viewed or saved information cannot be recalled.</p>
    <Button variant="secondary" loading={busy} onClick={() => void exportData()}>Download my personal data</Button>
    <h3>What’s included and what needs a review</h3>
    <p className="auth-hint">JSON includes your profile, preferences, consents and messages you sent. Photo files remain available in your private gallery. Other people’s information and restricted evidence require an individual access review. Controller and request contact details await owner approval; public Beta is blocked.</p>
    </Surface>
    <Surface as="section" className="account-section account-danger">
    <h2>Delete account</h2>
    <p className="auth-copy">This cannot be undone. An accepted request closes application access, stops matching, closes conversations and Connections, and revokes sharing. A server worker must remove profile data and photo files and revoke Auth sessions. Messages, matching history, consent records and moderation evidence remain restricted pending a retention review. A queued request is not completed erasure.</p>
    <Field label="Current password" type="password" autoComplete="current-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)}/>
    <Field label="Type DELETE" autoComplete="off" value={confirmation} disabled={busy} onChange={e => setConfirmation(e.target.value)}/>
    <label className="privacy-confirmation"><input type="checkbox" checked={deliberate} disabled={busy} onChange={e => setDeliberate(e.target.checked)}/> I understand that access closes immediately after acceptance and full erasure remains pending until verified.</label>
    <Button variant="danger" loading={busy} disabled={!deliberate || confirmation !== 'DELETE' || !password} onClick={() => void remove()}>Request account deletion</Button>
    {error && <p role="alert" className="auth-error">{error}</p>}
    </Surface>
    <Surface as="section" className="account-section"><h2>Deletion status</h2><p>An accepted request is not completed erasure. Use your saved receipt to check progress and any pending retention review.</p><nav className="settings-links" aria-label="Deletion status and privacy notice"><Link to="/account-deletion">Check deletion status</Link><Link to="/privacy">Privacy notice</Link></nav></Surface>
  </section>
}
