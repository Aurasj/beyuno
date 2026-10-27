import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createAccountProfileService } from '../profile/profile-service'
import type { SavedProfile } from '../onboarding/profile'
import { GENDERS } from '../onboarding/profile'
import { Surface } from '../components/ui/Surface'
import '../profile/profile.css'

export function ProfilePage() {
  const { user, isLoading, error, recovery } = useAuth()
  return user && !isLoading && !error && recovery !== 'active' && recovery !== 'blocked'
    ? <ProfileHub key={user.id} userId={user.id} />
    : <p role="status">Checking your session…</p>
}

function ProfileHub({ userId }: { userId: string }) {
  const service = useMemo(() => createAccountProfileService(supabase, userId), [userId])
  const [profile, setProfile] = useState<SavedProfile | null>(null)
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    void service.load().then(value => { if (active) setProfile(value) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [service, attempt])
  const gender = profile?.gender === 'self_describe' ? profile.gender_custom : GENDERS.find(item => item.value === profile?.gender)?.label
  return <div className="profile-design profile-hub">
    <h1>My Profile</h1><p className="auth-subtitle">Your space, your choices. This overview is visible only to you.</p>
    {profile ? <Surface as="section" className="profile-overview" aria-label="Your profile summary">
      <div className="profile-summary"><span className="profile-avatar" aria-hidden="true">{Array.from(profile.first_name?.trim() || '?')[0].toLocaleUpperCase()}</span>
        <div><h2>{profile.first_name || 'Your profile'}</h2><p>{profile.city || 'City not provided'}</p></div></div>
      <p>{gender || 'Gender not provided'}</p><p className="profile-bio">{profile.bio || 'No bio added yet. A few words can say a lot.'}</p>
    </Surface> : failed ? <div><p className="auth-error" role="alert">We couldn’t load your profile. Check your connection and try again.</p>
      <button className="profile-secondary" type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>Try again</button></div>
      : <p className="auth-copy" role="status">Loading your profile…</p>}
    <nav className="profile-hub-links" aria-label="Profile and account">
      {[
        ['/app/profile/edit', 'Edit Profile', 'Your personal introduction'],
        ['/app/preferences', 'Dating Preferences', 'Who you would like to meet'],
        ['/app/profile/interests', 'Interests & Disclosure', 'Your interests and separate sharing choice'],
        ['/app/profile/photos', 'My Private Photos', 'Manage up to three private photos'],
        ['/app/settings', 'Settings', 'Notifications and account settings'],
        ['/account-privacy', 'Privacy', 'Personal-data export and account deletion'],
        ['/app/safety', 'Safety & Support', 'Notices, reports and appeals'],
      ].map(([to, label, detail]) => <Link key={to} to={to}><span>{label}<small>{detail}</small></span><span aria-hidden="true">›</span></Link>)}
    </nav>
  </div>
}
