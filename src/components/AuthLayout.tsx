import type { ReactNode } from 'react'
import { Wordmark } from './Wordmark'
import './auth.css'

export function AuthLayout({ children, variant = 'default' }: { children: ReactNode; variant?: 'default' | 'chat' }) {
  return (
    <main className={`auth-page${variant === 'chat' ? ' chat-layout' : ''}`}>
      <div className="auth-container">
        <div className="auth-brand"><Wordmark /></div>
        <p className="auth-eyebrow">A little less searching. A little more connection.</p>
        <section className="auth-card">{children}</section>
        <p className="auth-footer">Something meaningful starts with one person.</p>
      </div>
    </main>
  )
}
