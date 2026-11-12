import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createInterestsService } from '../profile/interests-service'
import { createPhotoService } from '../profile/photo-service'
import { InterestsEditor } from '../profile/InterestsEditor'
import { PhotoManager } from '../profile/PhotoManager'
import '../profile/profile.css'

export function ProfileDetailsPage({ photos = false }: { photos?: boolean }) {
  const auth = useAuth()
  return auth.user && !auth.isLoading && !auth.error && auth.recovery === 'none'
    ? <Details key={`${auth.user.id}:${photos}`} userId={auth.user.id} photos={photos} />
    : <p role="status">Checking your session…</p>
}
function Details({ userId, photos }: { userId: string; photos: boolean }) {
  const interests = useMemo(() => createInterestsService(supabase, userId), [userId])
  const gallery = useMemo(() => createPhotoService(supabase, userId), [userId])
  return <div className="profile-design">
    <h1>{photos ? 'My Private Photos' : 'Interests & Disclosure'}</h1>
    {photos ? <PhotoManager service={gallery} /> : <>
      <p lang="en" className="auth-subtitle">Saving interests does not enroll you in automatic disclosure.</p>
      <InterestsEditor service={interests} />
      <section lang="en" className="profile-section"><h2>Disclosure choices</h2>
        <p className="auth-copy">Read the notice and choose whether to enroll or withdraw an existing choice. Photo sharing always requires separate approval from both people.</p>
        <Link className="auth-back" to="/app/disclosure">Review disclosure choices</Link>
      </section>
    </>}
  </div>
}
