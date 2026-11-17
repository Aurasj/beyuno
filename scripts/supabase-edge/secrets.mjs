// Code-level least privilege. Supabase's project secret store is NOT a
// per-function vault: trusted code/RCE in another function can access project keys.
export const databaseScopes=Object.freeze({
 matching:{login:'beyuno_matching_edge_login',role:'matching_contract_worker',prefix:'BEYUNO_MATCHING_',host:'HOST',user:'USER',password:'PASSWORD',mode:'CONNECTION_MODE',port:'PORT'},
 gallery:{login:'beyuno_photo_login',role:'photo_storage_backend',prefix:'BEYUNO_PHOTO_',host:'DB_HOST',user:'DB_USER',password:'DB_PASSWORD',mode:'DB_CONNECTION_MODE',port:'DB_PORT'},
 cleanup:{login:'beyuno_ingress_cleanup_login',role:'photo_ingress_cleanup',prefix:'BEYUNO_INGRESS_',host:'DB_HOST',user:'CLEANUP_DB_USER',password:'CLEANUP_DB_PASSWORD',mode:'DB_CONNECTION_MODE',port:'DB_PORT'},
 push:{login:'beyuno_push_login',role:'push_delivery_backend',prefix:'BEYUNO_PUSH_',host:'DB_HOST',user:'DB_USER',password:'DB_PASSWORD',mode:'DB_CONNECTION_MODE',port:'DB_PORT'},
 privacy:{login:'beyuno_privacy_login',role:'account_privacy_backend',prefix:'BEYUNO_PRIVACY_',host:'DB_HOST',user:'DB_USER',password:'DB_PASSWORD',mode:'DB_CONNECTION_MODE',port:'DB_PORT'},
 email:{login:'beyuno_safety_email_login',role:'safety_email_backend',prefix:'BEYUNO_EMAIL_',host:'DB_HOST',user:'DB_USER',password:'DB_PASSWORD',mode:'DB_CONNECTION_MODE',port:'DB_PORT'},
})
export function databaseSecrets(kind,get){
 const s=databaseScopes[kind];if(!s)throw Error('EDGE_DATABASE_SCOPE_REJECTED')
 return {login:s.login,role:s.role,host:get(s.prefix+s.host),user:get(s.prefix+s.user),password:get(s.prefix+s.password),mode:get(s.prefix+s.mode),port:get(s.prefix+s.port)}
}
export function edgeSecretContract(){
 const business={
  matching:['BEYUNO_MATCHING_ENABLED','BEYUNO_MATCHING_PUBLICATION_ENABLED','BEYUNO_EDGE_MATCHING_TOKEN','BEYUNO_EDGE_SOLVER_MODE','BEYUNO_EDGE_SOLVER_PRIVATE_KEY'],
  gallery:['BEYUNO_PHOTO_FUNCTIONS_ENABLED','BEYUNO_PHOTO_STORAGE_SECRET_KEY','BEYUNO_PHOTO_PUBLISHABLE_KEY'],
  cleanup:['BEYUNO_INGRESS_ENABLED','BEYUNO_EDGE_CLEANUP_TOKEN','BEYUNO_INGRESS_STORAGE_SECRET_KEY'],
  push:['BEYUNO_PUSH_ENABLED','BEYUNO_EDGE_PUSH_TOKEN','BEYUNO_PUSH_VAPID_PUBLIC_KEY','BEYUNO_PUSH_VAPID_PRIVATE_KEY','BEYUNO_PUSH_VAPID_SUBJECT'],
  privacy:['BEYUNO_MANAGED_PHOTO_DELETION_ENABLED','BEYUNO_PRIVACY_ENABLED','BEYUNO_EDGE_PRIVACY_TOKEN','BEYUNO_PRIVACY_AUTH_SECRET_KEY','BEYUNO_PRIVACY_STORAGE_SECRET_KEY'],
  email:['BEYUNO_SAFETY_EMAIL_ENABLED','BEYUNO_EDGE_EMAIL_TOKEN','BEYUNO_RESEND_ENABLED','BEYUNO_RESEND_API_KEY','BEYUNO_EMAIL_FROM','BEYUNO_EMAIL_DOMAIN_VERIFIED','BEYUNO_EMAIL_TRACKING_DISABLED'],
 }
 return {providerBoundary:'project_wide_not_per_function',approval:'required_before_secret_upload',defaultAdminKeys:'never_used_by_adapters',
  components:Object.fromEntries(Object.entries(databaseScopes).map(([kind,s])=>[kind,{login:s.login,role:s.role,databaseKeys:[s.host,s.user,s.password,s.mode,s.port].map(x=>s.prefix+x),
   readonlyKeys:['BEYUNO_EDGE_'+kind.toUpperCase()+'_READONLY_TOKEN','BEYUNO_EDGE_'+kind.toUpperCase()+'_READONLY_EXPIRES_AT'],futureBusinessKeys:business[kind]}]))}
}
