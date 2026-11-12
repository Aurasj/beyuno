import { Link } from 'react-router-dom'
import { SecondChanceSetting } from '../daily/SecondChanceSetting'
import { NotificationControls } from '../notifications/NotificationControls'
import { useAuth } from '../auth/useAuth'

export function SettingsPage() {
    const { user } = useAuth()
    return <div className="settings-page account-design">
        <h1>Settings</h1><p className="auth-subtitle">Make this space your own.</p>
        <NotificationControls key={`notifications:${user?.id}`}/>
        <section className="beyuno-surface account-section" aria-labelledby="account-security-heading">
            <h2 id="account-security-heading">Account &amp; security</h2>
            <nav className="settings-links" aria-label="Account and security">
                <Link to="/app/profile">My Profile<span>Edit your personal information.</span></Link>
                <Link to="/app/preferences">Dating Preferences<span>Preferred genders, age range and relationship intention.</span></Link>
                <Link to="/forgot-password">Password recovery<span>Request a secure email link.</span></Link>
            </nav>
            <SecondChanceSetting/>
        </section>
        <section className="beyuno-surface account-section" aria-labelledby="privacy-safety-heading">
            <h2 id="privacy-safety-heading">Privacy &amp; safety</h2>
            <nav className="settings-links" aria-label="Privacy and safety">
                <Link lang="en" to="/account-privacy">Your data &amp; account deletion<span>Export your data and check your deletion request.</span></Link>
                <Link lang="en" to="/app/disclosure">Automatic profile disclosure<span>Review enrollment or withdraw your choice.</span></Link>
                <Link to="/app/safety">Safety, notices and appeals<span>Report, Block or ask for a review.</span></Link>
            </nav>
        </section>
        <section className="beyuno-surface account-section" aria-labelledby="help-heading">
            <h2 id="help-heading">Help</h2><Link to="/app/safety">Safety and support</Link>
            <h3>Use Beyuno your way</h3><p>Install optionally from a compatible Android or desktop browser’s menu. On iPhone or iPad, use Safari → Share → Add to Home Screen, then open the installed app to enable notifications.</p>
            <p>You can also keep using the website. Private conversations and photos are not cached for offline viewing.</p>
        </section>
        <section lang="en" className="beyuno-surface account-section" aria-labelledby="legal-heading">
            <h2 id="legal-heading">Legal</h2><nav className="settings-links" aria-label="Legal"><Link to="/terms">Terms of Service</Link><Link to="/privacy">Privacy Policy</Link></nav>
            <p>Legal documents await owner review and are not approved for beta admission.</p>
        </section>
    </div>
}
