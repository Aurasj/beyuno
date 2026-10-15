// DEV-only mock editor; never imported by production routing.
import { useMemo, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { InterestsEditor } from '../InterestsEditor'
import { INTERESTS_VERSION, readInterestIds } from '../interests'
import type { InterestSelection } from '../interests'
import { demoEnabled } from '../../chat/demo/demo-transport'
import { DisclosureEnrollmentPanel } from '../DisclosureEnrollmentPanel'
import { DISCLOSURE_NOTICE, DISCLOSURE_NOTICE_VERSION } from '../disclosure-notice'
import type { EnrollmentStatus, DisclosureEnrollmentService } from '../disclosure-enrollment-service'
import '../../chat/demo/demo.css'
export function Component() {
 const location = useLocation()
 const saved = useRef<InterestSelection>({ catalog_version: INTERESTS_VERSION, ids: [], revision: 0 })
 const enrollment = useRef<EnrollmentStatus>({notice_version:DISCLOSURE_NOTICE_VERSION,active:false,revision:0,accepted_at:null,revoked_at:null})
 const fail = useRef(false)
 const service = useMemo(() => {
  return { async load() { return { ...saved.current, ids: [...saved.current.ids] } }, async save(ids: unknown, revision: number) {
   if (revision !== saved.current.revision) throw new Error('Reload interests.')
   saved.current = { catalog_version: INTERESTS_VERSION, ids: readInterestIds(ids), revision: revision+1 };return { ...saved.current, ids: [...saved.current.ids] }
  } }
 }, [])
 const disclosure = useMemo<DisclosureEnrollmentService>(()=>({
  async load() {return {notice_version:DISCLOSURE_NOTICE_VERSION,notice:DISCLOSURE_NOTICE,preview:{interests:[...saved.current.ids],first_name:'Demo Avery',age:30,bio:'A fictional profile for this notice preview.'},eligible:true,token:crypto.randomUUID(),expires_at:new Date(Date.now()+600000).toISOString(),enrollment:{...enrollment.current}}},
  async enroll() {await new Promise(resolve=>setTimeout(resolve,120));if(enrollment.current.active)throw new Error('Already enrolled');enrollment.current={notice_version:DISCLOSURE_NOTICE_VERSION,active:true,revision:enrollment.current.revision+1,accepted_at:new Date().toISOString(),revoked_at:null};if(fail.current){fail.current=false;throw new Error('Simulated lost response')}return {...enrollment.current}},
  async withdraw() {await new Promise(resolve=>setTimeout(resolve,120));enrollment.current={...enrollment.current,active:false,revision:enrollment.current.revision+1,revoked_at:new Date().toISOString()};if(fail.current){fail.current=false;throw new Error('Simulated lost response')}},
 }),[])
 if (!demoEnabled(import.meta.env.DEV, window.location.hostname, new URLSearchParams(location.search).get('demo'))) return <p>Preview is off.</p>
 return <main className="chat-demo-page"><div className="auth-card"><p>DEVELOPMENT PREVIEW · No accounts or backend requests</p><InterestsEditor service={service} /><button className="profile-secondary" type="button" onClick={()=>{fail.current=true}}>Lose next disclosure response</button><DisclosureEnrollmentPanel service={disclosure}/></div></main>
}
