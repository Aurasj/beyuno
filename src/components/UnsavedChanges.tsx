import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'
import { Sheet } from './ui/Sheet'
import { Button } from './ui/Button'

// UI-only guard. Closing a browser cannot cancel a submitted save.
export function UnsavedChanges({ dirty, busy }: { dirty: boolean; busy: boolean }) {
  const blocker = useBlocker(dirty || busy)
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])
  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty && !busy) blocker.proceed()
  }, [blocker, dirty, busy])
  return <Sheet open={blocker.state === 'blocked'} title={busy ? 'Saving your profile…' : 'Leave without saving?'}
    description={busy ? 'Please wait for the save result before leaving. Closing the browser cannot cancel a submitted save.' : 'Your unsaved edits will be discarded. Stay to keep editing.'}
    onOpenChange={open => { if (!open && blocker.state === 'blocked') blocker.reset() }}>
    <div className="profile-actions">
      <Button onClick={() => { if (blocker.state === 'blocked') blocker.reset() }}>Stay and edit</Button>
      <Button variant="secondary" disabled={busy} onClick={() => { if (blocker.state === 'blocked') blocker.proceed() }}>Leave without saving</Button>
    </div>
  </Sheet>
}
