// This version identifies this exact notice, independently of Terms acceptance.
export const DISCLOSURE_NOTICE_VERSION = 'profile-disclosure-notice-v2'
export const DISCLOSURE_NOTICE = {
 title: 'Let the conversation reveal a little more',
 paragraphs: [
  'With your choice to enroll, eligible details from your dating profile become available automatically at Levels 1–3. There is no confirmation button at each milestone.',
  'Only the other authorized participant in your conversation can receive these details. Your conversations and messages do not become public.',
  'Please leave contact details, precise locations and sensitive information out of your biography and other profile text.',
  'Someone may remember or save information they have viewed. Withdrawing stops future authorized disclosure, but cannot reliably retrieve or erase what another person has already seen.',
  'Your profile photos are private by default. Reaching Level 4 does not share them automatically. In an eligible conversation, sharing requires separate approval from both of you to share your current photos with each other.',
  'You can withdraw your photo approval in that conversation. This stops future authorized photo access, but cannot take back photos someone has already seen or saved.',
 ],
 milestones: [
  { level: 1, total: 5, each: 2, fields: 'Your selected interests and hobbies' },
  { level: 2, total: 10, each: 4, fields: 'Your first name and computed age, plus interests' },
  { level: 3, total: 15, each: 6, fields: 'Your short biography, plus earlier details' },
  { level: 4, total: 20, each: 8, fields: 'Photo-sharing eligibility only; photos stay private until you both approve' },
 ],
 choice: 'I have reviewed this notice and my profile preview, and choose automatic profile disclosure.',
 pause: 'Pausing future matching does not withdraw disclosure from an existing authorized conversation. You can withdraw disclosure separately here.',
} as const
