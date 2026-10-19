import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { supabase } from '../lib/supabase'
import { createChatTransport } from '../chat/chat-transport'
import { ChatWindow } from '../chat/ChatWindow'

export function ChatPage() {
 const auth = useAuth()
 const userId = auth.user?.id, sessionKey = auth.session?.access_token
 const { conversationId } = useParams()
 // A URL is only a request to authorize this ID, never evidence of a match.
 const transport = useMemo(() => userId && sessionKey && !auth.isLoading && !auth.error && auth.recovery === 'none' && conversationId
  ? createChatTransport(supabase, userId, conversationId) : null,
 [userId, sessionKey, auth.isLoading, auth.error, auth.recovery, conversationId])
 if (!auth.user || auth.isLoading || auth.error || auth.recovery !== 'none') return <p role="status">Checking your session…</p>
 return <><ChatWindow transport={transport} />{conversationId&&<Link className="safety-chat-link" to={`/app/safety?conversation=${encodeURIComponent(conversationId)}`}>Report or Block this person</Link>}<Link className="safety-chat-link" to="/app/safety">Safety and support</Link></>
}
