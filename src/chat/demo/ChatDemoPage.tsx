import { useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChatWindow } from '../ChatWindow'
import { createDemoTransport, demoEnabled, progressExamples } from './demo-transport'
import type { DemoMode, ProgressExample, DemoEnrollment, DemoChoice, DemoPhotos } from './demo-transport'
import './demo.css'

export function Component() {
 const location = useLocation()
 const [mode,setMode] = useState<DemoMode>('active')
 const [generation,setGeneration] = useState(0)
 const [example,setExample] = useState<ProgressExample>('level-0')
 const [enrollment,setEnrollment] = useState<DemoEnrollment>('enrolled')
 const [emptyInterests,setEmptyInterests] = useState(false)
 const [choice,setChoice] = useState<DemoChoice>('none'), [photos,setPhotos] = useState<DemoPhotos>('none')
 const demo = useMemo(() => createDemoTransport(mode, generation, example, enrollment, emptyInterests, choice, photos),[mode,generation,example,enrollment,emptyInterests,choice,photos])
 if (!demoEnabled(import.meta.env.DEV, window.location.hostname, new URLSearchParams(location.search).get('demo'))) return <main className="chat-demo-page"><h1>Chat preview is off</h1><p>This local demo requires explicit developer activation.</p></main>
 return <main className="chat-demo-page"><div className="chat-demo-wrap">
  <div className="chat-demo-banner"><strong>DEVELOPMENT DEMO · MOCK DATA</strong><p>No matches are created. No messages reach Supabase.</p></div>
  <details className="chat-demo-controls"><summary>Demo controls</summary><div className="chat-demo-actions">
   <label>Demo conversation state <select aria-label="Demo conversation state" value={mode} onChange={event => {setMode(event.target.value as DemoMode);setGeneration(value => value + 1)}}>
    {([['active','Active'],['empty','Empty'],['loading','Loading'],['scheduled','Scheduled'],['permanent','Finalized mutual Keep · permanent Connection'],['expired','Expired'],['ended','Ended Connection'],['unavailable','Unavailable'],['network','Network failure']] as const).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
   </select></label>
   <label>Your private choice <select aria-label="Your private choice" value={choice} onChange={event => {setChoice(event.target.value as DemoChoice);setGeneration(n=>n+1)}}><option value="none">Not chosen</option><option value="keep">Keep · no permanence yet</option><option value="let_go">Let go · resolves at expiration</option></select></label>
   <label>Independent photo approvals <select aria-label="Independent photo approvals" value={photos} onChange={event => {setPhotos(event.target.value as DemoPhotos);setGeneration(n=>n+1)}}><option value="none">Neither approved</option><option value="self">Only you approved</option><option value="both">Both approved · no demo images</option></select></label>
   <label>Disclosure enrollment <select aria-label="Disclosure enrollment" value={enrollment} onChange={event => {setEnrollment(event.target.value as DemoEnrollment);setGeneration(value => value + 1)}}>
    <option value="enrolled">Enrolled · synthetic only</option><option value="missing">Missing enrollment</option><option value="revoked">Revoked enrollment</option>
   </select></label>
   <label>Conversation progress <select aria-label="Conversation progress" value={example} onChange={event => {setExample(event.target.value as ProgressExample);setGeneration(value => value + 1)}}>
    {Object.entries(progressExamples).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
   </select></label>
   <button type="button" onClick={() => demo.interruptNextSend()}>Interrupt next send</button>
   <label><input type="checkbox" checked={emptyInterests} onChange={event => {setEmptyInterests(event.target.checked);setGeneration(n => n+1)}} />Empty shared interests</label>
   <button type="button" onClick={() => demo.failNextRead()}>Fail next refresh</button>
   <button type="button" onClick={() => demo.failNextProgress()}>Fail next progress refresh</button>
   <button type="button" onClick={() => demo.failNextDisclosure()}>Fail next details refresh</button>
   <button type="button" onClick={() => {demo.loseAccess();window.dispatchEvent(new Event('focus'))}}>Revoke conversation access</button>
   <button type="button" onClick={() => setGeneration(value => value + 1)}>Restart demo</button>
  </div></details>
  <ChatWindow key={generation} transport={demo.transport} demo />
 </div></main>
}
