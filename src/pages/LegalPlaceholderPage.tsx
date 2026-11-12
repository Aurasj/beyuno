import { Link, useSearchParams } from 'react-router-dom'
import { AuthLayout } from '../components/AuthLayout'
import { useRegistrationRelease } from '../auth/useRegistrationRelease'
import './legal-document.css'

export function LegalPlaceholderPage({ document }: { document: 'terms' | 'privacy' }) {
  const [params]=useSearchParams(),romanian=params.get('lang')==='ro'
  const registration=useRegistrationRelease({origin:window.location.origin,supabaseUrl:import.meta.env.VITE_SUPABASE_URL,production:import.meta.env.DEV===false})
  const published=romanian?registration.release?.translations?.ro[document]:registration.release?.[document]
  return <AuthLayout variant="entry"><article className="legal-document" lang={romanian?'ro':'en'}>
    <h1>{romanian?(document==='terms'?'Termeni de utilizare':'Politică de confidențialitate'):(document==='terms'?'Terms of Service':'Privacy Policy')}</h1>
    <nav aria-label="Legal document language"><Link to={`/${document}`}>English</Link> · <Link to={`/${document}?lang=ro`} lang="ro">Română</Link></nav>
    {published?<><p className="auth-hint">{romanian?'Versiunea':'Version'} {published.version}</p><div className="legal-approved-text">{published.text}</div></>:romanian?<>
      <div className="auth-notice"><strong>Document în curs de revizuire, neaprobat pentru beta.</strong></div>
      <p>Beyuno este o beta personală gratuită, pe bază de invitație, pentru adulți. Identitatea operatorului, contactul verificat, temeiurile și păstrarea trebuie aprobate înainte de admitere. Traducerile sunt în curs de revizuire și nu sunt publicate automat.</p>
      <p>Acceptarea termenilor, consimțământul pentru preferințe sensibile, divulgarea și aprobarea foto sunt alegeri distincte. Expirarea unei conversații sau acceptarea ștergerii nu dovedește eliminarea fizică a istoricului. Revizuirea beta la aproximativ trei luni nu șterge automat conturile.</p>
      <p>Fotografiile și ștergerea conturilor cu fotografii rămân blocate până la verificarea procesării și a dovezilor necesare. Pentru acces, rectificare, ștergere sau opoziție este necesar un contact verificat, încă neconfirmat.</p>
    </>:<>
      <div className="auth-notice"><strong>Draft development notice — not approved for public Beta.</strong></div>
      <p>Beyuno is a free, invitation-only personal beta for adults aged 18 or older. Operator identity, a verified receiving contact, legal bases and enforceable retention must be approved before admission. Draft text and local tests are not publication approval.</p>
      <p>Terms acceptance, sensitive-preference consent, automatic disclosure, photo approvals and notifications are separate choices. The new preference-consent and bounded-retention implementations are local migration candidates, not active Cloud protections.</p>
      <p>Conversation expiry closes access; it does not erase stored history. Accepted account deletion is staged and currently ends at retention review, not complete erasure. The three-month beta review does not automatically delete accounts. Immutable safety and fairness evidence cannot be silently removed.</p>
      <p>Photo upload and photo-bearing account deletion remain blocked pending hosted processing and unchanged erasure-evidence requirements. Export has limits, and access/correction/deletion/objection requests need a verified operator contact, still awaiting confirmation.</p>
      {document==='terms'&&<p>Version <strong>dev-0.1</strong> is for local development only and must never be submitted to a hosted Supabase project.</p>}
    </>}
    <p><Link to="/account-privacy">{romanian?'Confidențialitatea contului și cereri privind datele':'Account privacy and data requests'}</Link></p>
    <Link className="auth-back" to="/signup">{romanian?'Înapoi la înscriere':'Back to signup'}</Link>
  </article></AuthLayout>
}
