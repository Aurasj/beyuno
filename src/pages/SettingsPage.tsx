import { Link } from 'react-router-dom'
import { SecondChanceSetting } from '../daily/SecondChanceSetting'
import { PrivacyControls } from '../privacy/PrivacyControls'
import { NotificationControls } from '../notifications/NotificationControls'
import { useAuth } from '../auth/useAuth'

export function SettingsPage() {
    const { user } = useAuth()
    return <><h1>Settings</h1><p className="auth-subtitle">Make this space your own.</p><div className="auth-notice"><Link to="/app/preferences">Dating Preferences</Link><p className="auth-hint">Update preferred genders, age range, and relationship intention.</p></div><div className="auth-notice"><Link to="/app/disclosure">Automatic profile disclosure</Link><p className="auth-hint">Review the notice, choose enrollment or withdraw your choice.</p></div><div className="auth-notice"><Link to="/app/safety">Safety, notices and appeals</Link><p className="auth-hint">Get help, review safety decisions or send an appeal.</p></div><NotificationControls key={`notifications:${user?.id}`}/><SecondChanceSetting/><PrivacyControls key={user?.id}/><Link className="auth-back" to="/app/today">Back to Today</Link></>
}
