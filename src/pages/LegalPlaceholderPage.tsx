import { Link, useSearchParams } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import legalDocuments from '../legal/published-documents.json'
import './legal-document.css'

export function LegalPlaceholderPage({ document }: { document: 'terms' | 'privacy' }) {
  const [params] = useSearchParams(), romanian = params.get('lang') === 'ro'
  const published = romanian ? legalDocuments.ro[document] : legalDocuments.en[document]
  return <AuthLayout variant="entry"><article className="legal-document" lang={romanian ? 'ro' : 'en'}>
    <h1>{romanian ? (document === 'terms' ? 'Termeni de utilizare' : 'Politică de confidențialitate') : (document === 'terms' ? 'Terms of Service' : 'Privacy Policy')}</h1>
    <nav aria-label="Legal document language"><Link to={`/${document}`}>English</Link> · <Link to={`/${document}?lang=ro`} lang="ro">Română</Link></nav>
    <p className="auth-hint">{romanian ? 'Versiunea' : 'Version'} {published.version}</p>
    <div className="legal-approved-text">{published.text}</div>
    <p><Link to="/account-privacy">{romanian ? 'Confidențialitatea contului și cereri privind datele' : 'Account privacy and data requests'}</Link></p>
    <Link className="auth-back" to="/signup">{romanian ? 'Înapoi la înscriere' : 'Back to signup'}</Link>
  </article></AuthLayout>
}
