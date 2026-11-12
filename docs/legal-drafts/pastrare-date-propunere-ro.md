# Păstrarea datelor — propunere pentru beta, neaprobată și neactivată

Revizuire locală a surselor, 11 noiembrie 2026. Nu s-au consultat mesaje sau date
personale din Cloud și nu s-a executat ștergere. Ledgerul 58 este cel confirmat
în sesiunea de instalare precedentă, nu o nouă verificare Cloud în această revizuire.
Perioadele de mai jos sunt propuneri operaționale pentru aprobare, nu termene
impuse în general de RGPD și nici garanții deja implementate.

Beta se reevaluează aproximativ la trei luni calendaristice de la lansarea reală.
Revizuirea nu închide și nu șterge automat conturi. Nu există astăzi un cron de
ștergere care să aplice perioadele propuse în acest document.

## Situația reală și termenele propuse

| Date / scop | Propunere concretă și momentul de început | Implementare actuală și schimbarea necesară |
|---|---|---|
| Cont neconfirmat prin email | 7 zile de la creare; eliminare numai dacă emailul rămâne neconfirmat, nu există admitere finală, activitate autorizată sau caz de siguranță | Nu există această curățare. Necesită reconciliere Auth/profil și procedură autorizată, fără atingerea conturilor istorice/sintetice. |
| Cont activ, profil, preferințe, interese | Cât timp sunt necesare contului activ; evaluare la revizuirea beta. După cerere acceptată, țintă de eliminare operațională în 30 zile, numai după verificările obligatorii | Accesul este închis prin SQL, apoi workerul verifică Auth/Storage și elimină profilul/preferințele/interesele. Nu există un SLA de 30 zile. Fotografiile, datoria de curățare sau dovezile lipsă pot bloca procesarea. Un blocaj se escaladează, nu este declarat șters. |
| Mesaje și previzualizări de profil din conversații zilnice închise | 30 zile de la închiderea definitivă; numai elementele necesare unui caz activ se păstrează separat ca dovezi | Expirarea închide accesul, nu șterge mesajele. Mesajele și istoricul divulgării au protecții de imuabilitate. Necesită o cale nouă de ștergere/redactare autorizată și auditată; nu dezactivarea triggerelor ori ștergere directă cu drepturi largi. |
| Mesaje din legături permanente | Cât timp legătura este activă; apoi 30 zile de la încheiere/revocare, cu respectarea cererilor individuale și a dovezilor justificate | Nu există termenul/purjarea. Drepturile celuilalt participant trebuie tratate explicit; o cerere de ștergere nu permite eliminarea arbitrară a dosarului acestuia. |
| Date personale brute din intrări/snapshoturi de potrivire | 30 zile de la finalizarea rundei; apoi minimizarea conținutului personal, păstrând numai dovada necesară și istoricul minim de excludere | Publicațiile, digesturile, proveniența și FK-urile istorice sunt protejate. Este necesară proiectarea unei redactări compatibile cu verificarea dovezilor; nu se promite că ștergerea unui snapshot existent este deja posibilă. Dacă este necesară schimbarea contractului de dovadă, aceasta cere aprobare și migrare nouă. |
| Perechi anterioare, blocări și dovezi minime de echitate | Cât timp sunt necesare aplicării regulilor pentru conturile relevante; revizuire la fiecare 3 luni. Pentru resturi după închiderea ambelor conturi: țintă 90 zile, numai dacă nu mai sunt necesare regulilor sau unui caz documentat | Nu se introduce un TTL care ar permite repetarea unei potriviri interzise, ocolirea blocării sau revenirea unui cont interzis. Identificatorii pseudonimi rămân date personale. Reducerea/scoaterea lor necesită demonstrarea faptului că nu schimbă regulile și nu distruge proveniența. |
| Termeni și dovezi de consimțământ/retragere | Cât timp datele aferente sunt prelucrate, apoi 90 zile după închiderea contului sau eliminarea ultimei prelucrări aferente; excepție numai pentru o nevoie documentată | Acceptarea termenilor și divulgarea sunt înregistrate separat. Consimțământul distinct pentru preferințe sensibile încă lipsește. Nu există această purjare; dovezile de retragere trebuie păstrate cât sunt necesare împiedicării unei reactivări neautorizate. |
| Raport închis fără sancțiune și fără contestație în curs | 90 zile de la închiderea finală a cazului | Auditul, notificările și unele chitanțe sunt imuabile; FK-urile sunt restrictive. Necesită o procedură cu domeniu exact și jurnal separat de eliminare, care să păstreze integritatea moderării. |
| Dovezi pentru sancțiune/contestație încheiată | 180 zile de la încheierea sancțiunii sau a ultimei contestații, oricare este mai târziu; revizuire documentată pentru un caz încă activ | Nu există purjare. O interdicție permanentă nu este anulată de termen: păstrarea minimă necesară aplicării ei este revizuită trimestrial. Dovezile de conținut nu sunt justificate nelimitat numai pentru că există un identificator de interdicție. |
| Încărcări foto și carantină | Rezervare 10 minute existentă; încercare de curățare la rezultat terminal/expirare. Țintă de reconciliere a resturilor în 24 ore, nu promisiune de ștergere fizică | Lease, criptare, fencing și datorie de curățare există; execuția găzduită/schedule nu este activată. Nu se șterge jurnalul sau cheia de protecție contra scrierilor întârziate înainte de clarificarea tuturor scrierilor. La 24 ore un caz incert se escaladează; dovada lipsă rămâne lipsă. |
| Fotografii din galerie | Cât timp sunt alese în galerie; cererile de eliminare trebuie procesate fără întârziere nejustificată. Țintă de reconciliere 24 ore după înlocuire sau cererea de eliminare din galerie | Retragerea aprobării în conversație revocă accesul, dar NU cere automat ștergerea galeriei proprietarului. Regula actuală de dovadă a erasure rămâne obligatorie. Nu se aprobă un termen de dispariție a tuturor copiilor interne din Storage. |
| Abonări Push | Numai în sesiunea/dispozitivul autorizat și cât sunt active; eliminarea materialului de abonare în 24 ore după revocarea definitivă | Revocarea, dezabonarea și invalidarea la închiderea contului există. Triggerul push_privacy elimină abonările și evenimentele contului la retention_review. În afara acestui flux, unele rânduri inactive pot rămâne; eliminarea lor limitată trebuie pregătită. Nu se păstrează endpointuri și chei în jurnale de depanare. |
| Evenimente și livrări Push finalizate | Păstrarea regulii existente: eliminare la mai mult de 1 zi după expirarea evenimentului, numai fără livrare leased/uncertain | push_tick elimină lease-uri expirate, anulează livrări pending expirate și șterge evenimentele expirate de peste 1 zi fără livrări leased/uncertain; livrările dependente au ON DELETE CASCADE. Serviciul găzduit nu este activat, deci execuția acestei curățări nu este demonstrată în Cloud. Cazurile incerte se revizuiesc separat; nu se șterg pentru a permite retrimiterea. |
| Outbox și încercări de email operațional | 30 zile de la confirmarea finală; cazurile incerte sunt revizuite după 24 ore și nu sunt reluate automat după expirarea deduplicării furnizorului | Migrarea 58 păstrează gardul durabil de încercare/payload și revizuirea după 23 ore. Nu există purjarea 30 zile. Gardul și dovezile minime nu se elimină dacă o nouă încercare ar deveni posibilă sau dacă notificarea este încă necesară cazului de siguranță. |
| Jurnale proprii de diagnostic / securitate | 7 zile pentru diagnostic fără conținut privat;30 zile pentru evenimente de securitate justificate | Nu este implementată o politică comună de export/expirare. Se evită conținutul mesajelor, imaginile, parolele și tokenurile. Păstrarea logurilor furnizorilor trebuie verificată separat; aceste valori nu o controlează. |
| Dovezi de ștergere și datorie tehnică | Revizuire la 30 zile; date minime timp de 90 zile după închiderea verificată a cererii. Fencingul necesar împiedicării unor scrieri/reîncercări vechi nu se elimină fără dovada siguranței | Starea actuală se termină la retention_review/erasure_complete:false. Nu există o finalizare a întregii retenții sau o purjare a evidențelor; propunerea nu creează o excepție de la cerința foto. |
| Copii de siguranță și evidențe ale furnizorilor | Pentru eventuale copii controlate de operator: propunere 30 zile, acces restricționat, reaplicarea ștergerilor la restaurare. Pentru furnizori: limita efectivă trebuie cunoscută și aprobată înaintea unei promisiuni | Nu există un backup nou creat aici. Nu inventăm 30 zile de păstrare la Supabase, Netlify sau Resend. Backupul bazei de date nu dovedește tratamentul tuturor copiilor de obiecte Storage. |

## Cum pot deveni perioadele aplicabile tehnic

1. Aprobare a scopurilor/temeiurilor și termenelor exacte. Adăugarea unei date de
   revizuire nu modifică stările de eligibilitate, conturile sau ceasurile serverului.
2. O migrare nouă, forward-only, pentru un registru de retenție și operațiuni strict
   autorizate. Acesta nu este inclus în migrarea 59 și nu este pregătit/instalat aici.
   Registrele trebuie să păstreze sursa termenului, obiectul/domeniul, motivul legal,
   blocajul, încercările și dovada rezultatului; fără conținut privat în loguri.
3. Proceduri SQL cu drepturi limitate, domeniu exact, blocarea ciclului de viață,
   verificări pentru conturi/scope-uri sintetice și protecție contra concurenței.
   Pentru tabelele imuabile trebuie proiectată o excepție de erasure controlată și
   auditată sau o reprezentare minimizată compatibilă cu dovezile; nu dezactivarea
   triggerelor și nu reutilizarea curățării speciale a fixture-urilor.
4. Worker bounded, lease, idempotency, verificare după operațiune și reconciliere
   read-only în caz de rezultat incert. Accesul rămâne închis când dovada lipsește.
   Niciun job nu este instalat sau activat prin acest document.
5. Un caz păstrat peste termen cere motiv, domeniu minim, acces limitat, revizuire
   la 30 zile și închidere când motivul dispare. Nu se acceptă un hold generic „siguranță”
   fără verificare și nu se șterge o dovadă necesară unui litigiu activ pentru a bifa
   o perioadă. Excepțiile nu anulează dreptul persoanei la o explicație.

## Consimțământ pentru categorii speciale: golul real

`dating_preferences.preferred_genders`, profilul și textele libere pot dezvălui
date din art.9. Fluxul salvează preferințele separat de înscrierea în divulgare.
`legal_acceptances` înregistrează numai termenii; nu este registru de consimțământ
special. Nici permisiunea foto și nici acceptarea Politicii nu pot fi reutilizate
ca aprobare generală a acestor prelucrări.

Înainte de a invoca art.9(2)(a) trebuie aprobată o alegere separată, nepreselectată,
pentru scopul specific și datele necesare, cu versiune, moment, sesiune și retragere
înregistrate durabil. Serverul trebuie să verifice această dovadă înaintea salvării/
folosirii datelor sensibile și a noilor runde. Retragerea trebuie să oprească
prelucrarea viitoare relevantă și să deschidă revizuirea datelor deja păstrate.
Nu se adaugă aici un checkbox fără RPC/registru și nu se declară acest gol rezolvat.
Textul separat propus pentru revizuire este în `texte-consimtamant-ro.json`.

## Surse și limitele revizuirii

- Mesaje și dovezi: `20261014020000_messaging_foundations.sql`,
  `20261012210000_matching_eligibility_snapshots.sql`,
  `20261015040000_informed_disclosure_enrollment.sql`,
  `20261016010000_operational_release_authority.sql`.
- Moderare: `20261020010000_safety_reporting_moderation.sql`, în special
  safety_immutable, FK-urile restrictive și curățarea strictă doar a fixture-urilor.
- Ștergere: `20261022010000_account_privacy.sql`, privacy_finish_operational și
  `scripts/account-privacy/cloud.mjs`, care refuză obiectele foto/datoria nerezolvată.
- Push/încărcare/email: migrațiile 55/56/58 și workerii lor existenți.

RGPD nu stabilește un termen unic pentru toate aceste date. Propunerile trebuie
justificate pe scop și aplicate printr-o procedură reală:
https://dataprotection.ie/en/faqs/responsibilities-data-controllers/how-long-should-personal-data-be-held-meet-obligations-imposed-gdpr
https://www.edpb.europa.eu/sme/learn-the-basics/data-protection-basics_en
Pentru consimțământ explicit:
https://www.dataprotection.ro/servlet/ViewDocument?id=2490
