import type { ReactNode } from 'react'
import { CalendarDays, Heart, UserRound } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Wordmark } from './Wordmark'
import { Surface } from './ui/Surface'
import './auth.css'
import '../styles/navigation-auth.css'

const destinations = [
  { to: '/app/today', label: 'Today', Icon: CalendarDays },
  { to: '/app/connections', label: 'Connections', Icon: Heart },
  { to: '/app/profile', label: 'Profile', Icon: UserRound },
]

// Rendered only inside AuthResolution after session and onboarding verification.
// Routes and backend authorization remain independent of this presentation.
export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const primary = destinations.some(({ to }) => pathname === to || pathname === `${to}/`)
  return <div className={`app-shell${primary ? ' app-shell--primary' : ''}`}>
    <a className="app-skip-link" href="#app-content">Skip to content</a>
    <header className="app-shell-header">
      <Wordmark />
      {!primary && <Link to="/app/profile">Back to Profile</Link>}
    </header>
    {primary && <nav className="app-navigation" aria-label="Main navigation">
      {/* This nav exists only on the exact primary paths. Prefix matching also
          preserves the active indication for React Router's trailing-slash URLs. */}
      {destinations.map(({ to, label, Icon }) => <NavLink key={to} to={to} className="app-navigation-link">
        <Icon size={22} aria-hidden="true" /><span>{label}</span>
      </NavLink>)}
    </nav>}
    <main className="app-shell-main" id="app-content" tabIndex={-1}>
      <Surface className="auth-card">{children}</Surface>
    </main>
  </div>
}
