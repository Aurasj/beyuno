import { useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChatWindow } from '../ChatWindow'
import { createDemoTransport, demoEnabled } from './demo-transport'
import type { DemoMode } from './demo-transport'
import './demo.css'

export function Component() {
 const location = useLocation()
 const [mode,setMode] = useState<DemoMode>('active')
 const [generation,setGeneration] = useState(0)
 const demo = useMemo(() => createDemoTransport(mode, generation),[mode,generation])
 if (!demoEnabled(import.meta.env.DEV, window.location.hostname, new URLSearchParams(location.search).get('demo'))) return <main className="chat-demo-page"><h1>Chat preview is off</h1><p>This local demo requires explicit developer activation.</p></main>
 return <main className="chat-demo-page"><div className="chat-demo-wrap">
  <div className="chat-demo-banner"><strong>DEVELOPMENT DEMO · MOCK DATA</strong><p>No matches are created. No messages reach Supabase.</p></div>
  <details className="chat-demo-controls"><summary>Demo controls</summary><div className="chat-demo-actions">
   <label>Demo conversation state <select value={mode} onChange={event => {setMode(event.target.value as DemoMode);setGeneration(value => value + 1)}}>
    {([['active','Active'],['empty','Empty'],['loading','Loading'],['scheduled','Scheduled'],['permanent','Permanent Connection'],['expired','Expired'],['unavailable','Unavailable'],['network','Network failure']] as const).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
   </select></label>
   <button type="button" onClick={() => demo.interruptNextSend()}>Interrupt next send</button>
   <button type="button" onClick={() => demo.failNextRead()}>Fail next refresh</button>
   <button type="button" onClick={() => setGeneration(value => value + 1)}>Restart demo</button>
  </div></details>
  <ChatWindow key={generation} transport={demo.transport} demo />
 </div></main>
}
