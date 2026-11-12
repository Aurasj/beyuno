// Romanian presentation only. Canonical server JSON and stored notice version stay unchanged.
import {DISCLOSURE_NOTICE,DISCLOSURE_NOTICE_VERSION} from './disclosure-notice'
import type {DisclosureNoticeBundle} from './disclosure-enrollment-service'
export const DISCLOSURE_TRANSLATION_VERSION='profile-disclosure-notice-v2-ro-1'
export const DISCLOSURE_NOTICE_RO={
  "title": "Lasă conversația să dezvăluie treptat mai multe",
  "paragraphs": [
    "Dacă alegi să te înscrii, detaliile eligibile din profilul tău devin disponibile automat la nivelurile 1–3. Nu există un buton de confirmare la fiecare prag.",
    "Numai celălalt participant autorizat din conversație poate primi aceste detalii. Conversațiile și mesajele tale nu devin publice.",
    "Nu include date de contact, locații precise sau informații sensibile în biografie și în celelalte texte din profil.",
    "O persoană poate reține sau salva informațiile văzute. Retragerea oprește divulgarea autorizată viitoare, dar nu poate recupera sau șterge în mod sigur ceea ce altcineva a văzut deja.",
    "Fotografiile din profil sunt private implicit. Nivelul 4 nu le dezvăluie automat. Într-o conversație eligibilă, partajarea necesită aprobarea separată a ambilor participanți pentru a vă arăta reciproc fotografiile curente.",
    "Poți retrage aprobarea foto în conversația respectivă. Aceasta oprește accesul autorizat viitor, dar nu poate recupera fotografiile deja văzute sau salvate."
  ],
  "milestones": [
    {
      "level": 1,
      "total": 5,
      "each": 2,
      "fields": "Interesele și hobby-urile selectate"
    },
    {
      "level": 2,
      "total": 10,
      "each": 4,
      "fields": "Prenumele și vârsta calculată, plus interesele"
    },
    {
      "level": 3,
      "total": 15,
      "each": 6,
      "fields": "Biografia scurtă, plus detaliile anterioare"
    },
    {
      "level": 4,
      "total": 20,
      "each": 8,
      "fields": "Numai eligibilitate pentru partajare; fotografiile rămân private până când aprobați amândoi"
    }
  ],
  "choice": "Am citit această informare și previzualizarea profilului meu și aleg divulgarea automată a profilului.",
  "pause": "Întreruperea potrivirilor viitoare nu retrage divulgarea dintr-o conversație deja autorizată. O poți retrage separat aici."
} as const
function canonical(value: unknown): string {
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
 if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}'
 return JSON.stringify(value)
}
export function romanianDisclosureNotice(bundle: Pick<DisclosureNoticeBundle,'notice'|'notice_version'>){
 if(bundle.notice_version!==DISCLOSURE_NOTICE_VERSION||bundle.notice_version!=='profile-disclosure-notice-v2'||canonical(bundle.notice)!==canonical(DISCLOSURE_NOTICE))throw Error('Recitește notificarea curentă înainte de a continua.')
 return DISCLOSURE_NOTICE_RO
}
