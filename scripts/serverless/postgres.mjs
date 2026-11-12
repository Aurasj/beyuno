// Fixed Cloud endpoints only. Physical SQL identities stay unsuffixed in RPC guards.
import {createHash,X509Certificate} from 'node:crypto'
import {Client,Pool} from 'pg'
import {fileURLToPath} from 'node:url'
export const project='exampleprojectrefabc'
export const sessionHost='aws-1-eu-central-1.pooler.supabase.com'
export const caSha256='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7'
// Additional names are configuration contracts only, never role provisioning.
const logins=new Set(['beyuno_matching_login','beyuno_photo_login','beyuno_ingress_login','beyuno_ingress_cleanup_login','beyuno_push_login','beyuno_safety_email_login','beyuno_privacy_login'])
export function databaseCaPath(mode,configured){
  return configured??(mode==='session'?fileURLToPath(new URL('../../netlify/certs/supabase-prod-ca.pem',import.meta.url)):'')
}
export function databaseEndpoint({host,user,mode='direct',port},physical){
  if(!logins.has(physical)||!['direct','session'].includes(mode)||(port!==undefined&&port!=='5432'&&port!==5432))throw Error('DATABASE_ENDPOINT_REJECTED')
  const expectedHost=mode==='session'?sessionHost:`db.${project}.supabase.co`
  const expectedUser=mode==='session'?`${physical}.${project}`:physical
  if(host!==expectedHost||user!==expectedUser)throw Error('DATABASE_ENDPOINT_REJECTED')
  return {host,port:5432,database:'postgres',user}
}
export function databaseTrust(ca,mode='direct'){
  if(typeof ca!=='string'||!ca.includes('-----BEGIN CERTIFICATE-----')||ca.includes('PRIVATE KEY'))throw Error('DATABASE_CA_REJECTED')
  if(mode==='session'){
    if(createHash('sha256').update(ca).digest('hex')!==caSha256)throw Error('DATABASE_CA_REJECTED')
    const cert=new X509Certificate(ca)
    if(!cert.ca||Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<=Date.now())throw Error('DATABASE_CA_REJECTED')
  }else if(mode!=='direct')throw Error('DATABASE_CA_REJECTED')
  return ca
}
// Pinned pg 8.23.1 authenticates using its password callback after the auth event.
// Never release a password for MD5/cleartext; pg verifies the SCRAM server proof.
export function scramClientClass(Base){
  return class extends Base{
    constructor(config){
      super(config)
      let selected=false,final=false
      const password=config.password
      this.password=async()=>{if(!selected)throw Error('DATABASE_SCRAM_REQUIRED');return password}
      this.connection.prependListener('authenticationSASL',m=>{selected=Array.isArray(m.mechanisms)&&m.mechanisms.some(x=>['SCRAM-SHA-256','SCRAM-SHA-256-PLUS'].includes(x))})
      this.connection.prependListener('authenticationSASLFinal',()=>{final=true})
      this.authenticatedTransport=()=>selected&&final&&this.connection.stream.encrypted===true&&this.connection.stream.authorized===true&&this.connection.stream.servername===config.host
    }
    connect(callback){
      if(!callback)return new Promise((resolve,reject)=>this.connect(error=>error?reject(error):resolve(this)))
      return super.connect(error=>{
        if(!error&&!this.authenticatedTransport())error=Error('DATABASE_AUTHENTICATION_REJECTED')
        if(error)this.connection.stream.destroy()
        callback(error)
      })
    }
  }
}
export const RestrictedClient=scramClientClass(Client)
export class RestrictedPool extends Pool{
  constructor(config){super({...config,Client:RestrictedClient})}
}
