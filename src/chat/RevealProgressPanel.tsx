import type { ProgressStatus, RevealProgress } from './chat-contract'

export function RevealProgressPanel({ status, progress, onRetry }: {
 status: ProgressStatus; progress: RevealProgress | null; onRetry: () => void;
}) {
 const ready = status === 'ready' && progress !== null
 const next = ready ? progress.next_level : null
 const milestone = next ? progress!.milestones[next.level - 1] : null
 const counts = ready ? progress.qualifying_messages : null
 return <section className="chat-progress" aria-label="Conversation milestones" aria-busy={status === 'loading'}>
  <div className="chat-progress-heading"><h2>Getting to know each other</h2>{ready && <span>Level {progress.unlocked_level} of 4</span>}</div>
  {!ready ? <div className="chat-progress-placeholder" role="status">
   <p>{status === 'loading' || status === 'idle' ? 'Checking conversation progress…' : 'Conversation progress is unavailable right now.'}</p>
   {status === 'unavailable' && <button className="chat-progress-retry" type="button" onClick={onRetry}>Retry progress</button>}
  </div> : <>
   <p className="chat-progress-next">{next && milestone ? `Next milestone: ${milestone.total_required} messages together, at least ${milestone.each_required} each.` : 'All conversation milestones unlocked'}</p>
   <div className="chat-progress-counts">
    {([['total', 'Together'], ['self', 'You'], ['other', 'Them']] as const).map(([key, label]) => {
     const required = milestone ? key === 'total' ? milestone.total_required : milestone.each_required : null
     return <div className="chat-progress-count" key={key}>
      <div><span>{label}</span><strong>{counts![key]}{required !== null && <small> / {required}</small>}</strong></div>
      {required !== null && <progress max={required} value={Math.min(counts![key], required)} aria-label={`${label}: qualifying messages toward level ${next!.level}`} aria-valuetext={`${counts![key]} qualifying messages; ${required} required`} />}
     </div>
    })}
   </div>
   <p className="chat-progress-note">{next && milestone ? 'The total and both individual contributions count.' : 'A little conversation goes a long way.'} Shared details appear below. Photos stay locked.</p>
  </>}
 </section>
}
