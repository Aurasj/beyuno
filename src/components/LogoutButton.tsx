import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'

export function LogoutButton() {
  const { signOut } = useAuth()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  async function logout() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const success = await signOut()
      if (success) navigate('/login', { replace: true })
      else if (mounted.current) setError('We couldn’t log you out. Check your connection and try again.')
    } catch {
      if (mounted.current) setError('We couldn’t log you out. Please try again.')
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <div className="mt-6">
      <button className="auth-submit" type="button" disabled={busy} onClick={logout}>{busy ? 'Logging out…' : 'Log out'}</button>
      <span className="sr-only" role="status">{busy ? 'Logging out. Please wait.' : ''}</span>
      {error && <p className="auth-error" role="alert">{error}</p>}
    </div>
  )
}
