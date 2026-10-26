import type { ReactNode } from 'react'
import { Wordmark } from './Wordmark'
import { Link } from 'react-router-dom'
import { Surface } from './ui/Surface'
import './auth.css'
import '../styles/navigation-auth.css'

export function AuthLayout({ children, variant = 'default' }: { children: ReactNode; variant?: 'default' | 'chat' | 'entry' }) {
  return (
    <main className={`auth-page${variant === 'chat' ? ' chat-layout' : variant === 'entry' ? ' auth-entry' : ''}`}>
      <div className="auth-container">
        <div className="auth-brand">{variant === 'entry' ? <Link to="/" aria-label="Beyuno home"><Wordmark /></Link> : <Wordmark />}</div>
        <p className="auth-eyebrow">A little less searching. A little more connection.</p>
        {variant === 'entry' ? <Surface as="section" className="auth-card">{children}</Surface> : <section className="auth-card">{children}</section>}
        <p className="auth-footer">Something meaningful starts with one person.</p>
      </div>
    </main>
  )
}
