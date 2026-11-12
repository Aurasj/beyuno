import type { DisclosureStatus, PeerDisclosure } from './chat-contract'
import { interestLabel } from '../profile/interests'
import '../profile/interests.css'

export function PeerDisclosurePanel({ status, disclosure, onRetry, photoSharingAvailable = false }: {
 status: DisclosureStatus; disclosure: PeerDisclosure | null; onRetry: () => void; photoSharingAvailable?: boolean;
}) {
 const ready = status === 'ready' && disclosure !== null
 const fields = ready ? disclosure.fields : null
 const personal = fields && (fields.interests?.length || fields.first_name !== undefined || fields.age !== undefined || fields.bio !== undefined)
 return <section className="chat-peer" tabIndex={0} aria-label="About your connection" aria-busy={status === 'loading'}>
  <h2>A little more about them</h2>
  {!ready ? <div className="chat-peer-status" role="status">
   <p>{status === 'loading' || status === 'idle' ? 'Checking shared details…' : status === 'undisclosed' ? 'Personal details haven’t been shared. You can keep chatting anonymously.' : 'Shared details are unavailable right now.'}</p>
   {status === 'unavailable' && <button className="chat-progress-retry" type="button" onClick={onRetry}>Retry details</button>}
  </div> : <>
   {personal ? <>
    {!!fields.interests?.length && <ul className="chat-peer-interests" aria-label="Shared interests">{fields.interests.map(id => <li key={id}>{interestLabel(id)}</li>)}</ul>}
    {(fields.first_name !== undefined || fields.age !== undefined) && <p className="chat-peer-name">{fields.first_name !== undefined && <span>{fields.first_name}</span>}{fields.first_name !== undefined && fields.age !== undefined && <span aria-hidden="true"> · </span>}{fields.age !== undefined && <span>{fields.age}<span className="sr-only"> years old</span></span>}</p>}
    {fields.bio !== undefined && <details className="chat-peer-bio"><summary>About them</summary><p>{fields.bio}</p></details>}
   </> : <p className="chat-peer-status">{disclosure.unlocked_level === 0 ? 'Anonymous for now. Let the conversation lead.' : disclosure.unlocked_level === 1 ? 'No interests shared yet. Keep getting to know each other here.' : 'No profile details to share yet.'}</p>}
   <p lang="en" className="chat-peer-photo">{photoSharingAvailable ? 'Photo sharing is separate and requires both people’s approval.' : 'Photos stay locked. Sharing needs separate approval from both people.'}</p>
  </>}
 </section>
}
