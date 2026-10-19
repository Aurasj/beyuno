import { Link } from 'react-router-dom'
import { SecondChanceSetting } from '../daily/SecondChanceSetting'

export function SettingsPage() {
    return <><h1>Settings</h1><p className="auth-subtitle">Make this space your own.</p><div className="auth-notice"><Link to="/app/preferences">Dating Preferences</Link><p className="auth-hint">Update preferred genders, age range, and relationship intention.</p></div><div className="auth-notice"><Link to="/app/disclosure">Automatic profile disclosure</Link><p className="auth-hint">Review the notice, choose enrollment or withdraw your choice.</p></div><SecondChanceSetting/><Link className="auth-back" to="/app/today">Back to Today</Link></>
}
