// This distinct purpose does not authorize disclosure, photo sharing or marketing.
export const SENSITIVE_PREFERENCE_VERSION = 'dating-preferences-consent-v1'
export const SENSITIVE_PREFERENCE_PURPOSE = 'dating-preferences-matching'
export const SENSITIVE_PREFERENCE_NOTICE = {
 en: {
  title: 'Your dating preferences are your choice',
  purpose: 'Beyuno uses your selected preferred genders, age range and relationship intention, together with your profile gender, to evaluate compatibility and prepare daily matches. These preferences may reveal your sexual orientation.',
  choice: 'I explicitly consent to Beyuno processing these dating preferences for compatibility and matching, including where they reveal my sexual orientation.',
  withdrawal: 'You can refuse or withdraw here. Matching that needs these preferences will stop. Withdrawal removes your current preferences and withdraws automatic profile disclosure; it does not delete existing messages or evidence retained for a documented lawful purpose. It does not automatically end an existing conversation. Giving consent again will not restore old preferences or photo approvals.',
  separate: 'This is separate from accepting the Terms, reading the Privacy Policy, automatic profile disclosure, photo approval and notifications. It does not authorize unrelated sensitive-data processing. Please do not add unnecessary sensitive information to your profile or messages.',
 },
 ro: {
  title: 'Preferințele de întâlnire sunt alegerea ta',
  purpose: 'Beyuno folosește genurile preferate, intervalul de vârstă și intenția relațională selectate, împreună cu genul din profil, pentru evaluarea compatibilității și pregătirea potrivirilor zilnice. Aceste preferințe pot dezvălui orientarea sexuală.',
  choice: 'Consimt explicit ca Beyuno să prelucreze aceste preferințe pentru compatibilitate și potrivire, inclusiv atunci când dezvăluie orientarea mea sexuală.',
  withdrawal: 'Poți refuza sau retrage alegerea aici. Potrivirile care necesită aceste preferințe se opresc. Retragerea elimină preferințele curente și retrage divulgarea automată a profilului; nu șterge mesajele existente sau dovezile păstrate pentru un scop legal documentat. Nu închide automat o conversație existentă. Un nou acord nu restabilește preferințele vechi sau aprobările foto.',
  separate: 'Alegerea este separată de acceptarea termenilor, citirea Politicii, divulgarea automată, aprobarea foto și notificări. Nu autorizează alte prelucrări sensibile. Nu include informații sensibile inutile în profil sau mesaje.',
 },
} as const
