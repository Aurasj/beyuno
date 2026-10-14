import type { ReactNode } from 'react'
import { Heart } from 'lucide-react'
import './auth.css'

export function AuthLayout({ children, variant = 'default' }: { children: ReactNode; variant?: 'default' | 'chat' }) {
  return (
    <main className={`auth-page${variant === 'chat' ? ' chat-layout' : ''}`}>
      <div className="auth-container">
        <div className="auth-brand" aria-hidden="true"><Heart size={20} strokeWidth={1.5} /></div>
        <p className="auth-eyebrow">A little less searching. A little more connection.</p>
        <section className="auth-card">{children}</section>
        <p className="auth-footer">Something meaningful starts with one person.</p>
      </div>
    </main>
  )
}
