import { Link } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'

export function LegalPlaceholderPage({ document }: { document: 'terms' | 'privacy' }) {
  return (
    <AuthLayout variant="entry">
      <article className="legal-document">
      <h1>{document === 'terms' ? 'Terms of Service' : 'Privacy Policy'}</h1>
      <div className="auth-notice"><strong>Draft development notice — not approved for public Beta.</strong></div>
      <p className="auth-copy">The controller identity, contact and lawful processing and retention decisions require owner and legal review. These technical controls do not establish GDPR compliance. Public launch is blocked until these details and an effective rights-request channel are published.</p>
      {document === 'terms' && <p className="auth-copy">Version <strong>dev-0.1</strong> is used only to test the local signup and acceptance flow. It must not be submitted to a remote or production Supabase project.</p>}
      {document === 'terms' ? <>
        <h2>Local development use</h2><p className="auth-copy">Beyuno currently supports adult test accounts, profile and preference editing, matching, private conversations, progressive disclosure, optional bilateral photo sharing, reporting and blocking. Do not upload another person’s photographs or confidential information. Reporting and blocking are available through Safety and conversations. Public service terms, eligibility, enforcement, liability and dispute provisions are awaiting review.</p>
        <p className="auth-copy">Account deletion requests close application access and sharing before a server worker verifies operational erasure. Retained evidence requires a separate review. This draft does not promise immediate complete erasure or a production matching service.</p>
      </> : <>
        <h2>Information and purposes</h2><p className="auth-copy">Account email and authentication information support account access and recovery. Birth date, gender, city, biography, interests, dating preferences and matching consent support adult eligibility, profile presentation and compatibility. Matching history, messages, disclosure choices and photo approvals support conversations and safety. Reports, blocks, appeals, moderation decisions and security records support abuse prevention and review.</p>
        <h2>Access and photo sharing</h2><p className="auth-copy">Database authorization restricts personal records to authorized users and services. Private photographs use a private Storage bucket and an authenticated processing service. Photo access requires an eligible conversation and current bilateral approval. Automatic profile disclosure requires informed enrollment; it can be withdrawn in Settings. Revocation stops future authorized access, but cannot erase copies another person has already seen or saved.</p>
        <h2>Export, deletion and retention</h2><p className="auth-copy">Settings offers a structured export of your own account, profile, preferences, consents and sent messages after the privacy migration is installed. Photo files are accessed separately through your gallery. Third-party information and restricted evidence require individual access review. Deletion requires password authentication and deliberate confirmation. Accepted requests stop application access, matching and sharing. Profile and preference records, photo files and credentials are erased by a separately operated server worker; the remaining Auth identifier is a restricted tombstone for historical foreign keys.</p>
        <p className="auth-copy">Messages, matching snapshots, consent history, reports, moderation material, security logs, backups and mail copies are not covered by a completed retention policy. These can contain personal data; they are not anonymous merely because login and profile data are removed. Requests remain pending retention review and are never labeled fully completed. Retention purposes, lawful bases, deadlines, exception reviews, backup expiry and recipient notifications require approval before public use.</p>
        <h2>Your rights and unresolved contacts</h2><p className="auth-copy">Access, correction, erasure, restriction, objection, consent withdrawal and portability requests need an effective contact and handling procedure. Controller identity, privacy contact, supervisory authority information, service providers, hosting locations and international transfer safeguards have not been approved. No contact address has been invented. Do not use this development service as a public Beta.</p>
      </>}
      <p><Link to="/account-privacy">Account privacy and data requests</Link></p>
      <Link className="auth-back" to="/signup">Back to signup</Link>
      </article>
    </AuthLayout>
  )
}
