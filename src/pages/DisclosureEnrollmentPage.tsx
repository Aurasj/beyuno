import { useMemo } from 'react'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createDisclosureEnrollmentService } from '../profile/disclosure-enrollment-service'
import { DisclosureEnrollmentPanel } from '../profile/DisclosureEnrollmentPanel'
function Enrollment({ userId }: { userId: string }) {
 const service=useMemo(()=>createDisclosureEnrollmentService(supabase,userId),[userId])
 return <div className="profile-design"><DisclosureEnrollmentPanel service={service}/></div>
}
export function DisclosureEnrollmentPage() {
 const auth=useAuth()
 return auth.user&&!auth.isLoading&&!auth.error&&auth.recovery==='none'?<Enrollment key={auth.user.id} userId={auth.user.id}/>:<p role="status">Checking your session…</p>
}
