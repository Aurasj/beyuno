// Local configuration validation only. No SMTP client, Cloud API or secret output.
// Supabase Auth remains the confirmation/recovery sender; application notifications
// do not acquire SMTP credentials and never send match/message email.
const origin='https://beyuno.example.invalid'
// Public setup contract only. Owner enters an independently restricted Resend
// sending key directly in Supabase Auth SMTP settings, never Vite/Netlify.
export function resendAuthEmailContract(){
 return {provider:'Resend Free',host:'smtp.resend.com',port:465,tls:'implicit',rejectUnauthorized:true,username:'resend',
  password:'owner_resend_sending_api_key_not_configured',domainVerification:'required',tracking:'disabled',
  confirmation:'supabase_auth_existing_template',recovery:'supabase_auth_existing_template',
  operational:'separate_existing_https_transport_with_durable_migration58_fence',
  credentialsConfigured:false,deliveryVerified:false}
}
const address=v=>typeof v==='string'&&v.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(v)
export function validateAuthEmailReadiness(config){
 const fail=()=>{throw Error('AUTH_EMAIL_CONFIGURATION_REJECTED')}
 if(!config||config.siteUrl!==origin||config.signupEnabled!==false||config.anonymousEnabled!==false||config.emailConfirmationRequired!==true)fail()
 const redirects=[origin+'/auth/callback',origin+'/reset-password']
 if(!Array.isArray(config.redirects)||config.redirects.length!==2||!redirects.every(r=>config.redirects.includes(r)))fail()
 const smtp=config.smtp
 if(!smtp||typeof smtp.host!=='string'||smtp.host.length>253||!/^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/.test(smtp.host)
  ||/\.(invalid|localhost|local)$/i.test(smtp.host)||!['465','587'].includes(String(smtp.port))
  ||smtp.tls!==(String(smtp.port)==='465'?'implicit':'starttls-required')||smtp.rejectUnauthorized!==true
  ||typeof smtp.username!=='string'||!smtp.username.length||smtp.username.length>320||/[\r\n\0]/.test(smtp.username)
  ||typeof smtp.password!=='string'||!smtp.password.length||/[\r\n\0]/.test(smtp.password)
  ||!address(smtp.sender)||smtp.domainVerified!==true||smtp.linkTracking!==false)fail()
 // This is a readiness statement, never a settings mutation or delivery proof.
 return {code:'AUTH_EMAIL_LOCAL_CONFIG_VERIFIED',authSender:'supabase-custom-smtp',confirmation:true,recovery:true,
  allowedRedirects:redirects,registration:'closed',externalDelivery:'not_tested',secrets:'not_returned'}
}
