import {readFile,lstat,realpath,open} from 'node:fs/promises'
import {constants} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {RestrictedClient,databaseEndpoint,databaseTrust,sessionHost,project} from '../serverless/postgres.mjs'
import {identitySql,failedAssertions,pairs,ledgerSql,ledgerFingerprint,capabilitySql,capabilityFingerprint} from './identity.mjs'
const root=new URL('../../',import.meta.url)
const ensure=v=>{if(v!==true)throw Error('rejected')}
export async function verifyBundle(pin){
 const bytes=await readFile(new URL('manifest.json',root))
 ensure(/^[a-f0-9]{64}$/.test(pin??'')&&createHash('sha256').update(bytes).digest('hex')===pin)
 const manifest=JSON.parse(bytes)
 ensure(manifest.kind==='beyuno-login-diagnostic-v2')
 for(const [name,hash]of Object.entries(manifest.files)){
  ensure(/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(name)&&!name.split('/').includes('..'))
  ensure(createHash('sha256').update(await readFile(new URL(name,root))).digest('hex')===hash)
 }
}
export async function privateConfig(path){
 ensure(await realpath(path)===path)
 const s=await lstat(path),p=await lstat(dirname(path))
 ensure(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size<=16384&&p.uid===s.uid&&(p.mode&0o777)===0o700)
 const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{const now=await f.stat();ensure(now.ino===s.ino&&now.dev===s.dev);return JSON.parse(await f.readFile('utf8'))}finally{await f.close()}
}
export async function optionsFor(config,user,env){
 ensure(Object.hasOwn(pairs,user)&&Object.keys(config).sort().join()===['database','host','mode','password','port','project'].join())
 ensure(config.project===project&&config.host===sessionHost&&config.mode==='session'&&config.port===5432&&config.database==='postgres'&&typeof config.password==='string'&&config.password.length>=20)
 ensure(!Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$|^NODE_(DEBUG|DEBUG_NATIVE|OPTIONS|EXTRA_CA_CERTS|USE_ENV_PROXY)$/i.test(k))&&env.NODE_TLS_REJECT_UNAUTHORIZED!=='0')
 const ca=databaseTrust(await readFile(new URL('netlify/certs/supabase-prod-ca.pem',root),'utf8'),'session')
 return {...databaseEndpoint({host:sessionHost,user:user+'.'+project,mode:'session'},user),password:config.password,
  ssl:{ca,rejectUnauthorized:true,servername:sessionHost},application_name:'beyuno_credential_readonly_probe',connectionTimeoutMillis:5000,query_timeout:7000,
  options:'-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=2000 -c transaction_timeout=10000'}
}
export async function diagnose(client,user){
 let stage='tcp_connect',tx=false,primary,assertions,lost=false,rollback='not_needed',disconnect='ok'
 const con=client.connection
 client.on('error',()=>{lost=true})
 con.stream.once('lookup',e=>{stage=e?'dns':'tcp_connect'})
 con.prependListener('connect',()=>{stage='tls'})
 con.prependListener('sslconnect',()=>{stage='tls';con.stream.once('secureConnect',()=>{stage='startup'})})
 for(const e of ['authenticationSASL','authenticationSASLContinue','authenticationSASLFinal','authenticationMD5Password','authenticationCleartextPassword'])con.prependListener(e,()=>{stage='authentication'})
 try{
  ensure(Object.hasOwn(pairs,user));await client.connect()
  stage='authenticated_transport';ensure(client.authenticatedTransport()&&con.stream.remoteFamily==='IPv4')
  stage='begin_readonly';await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');tx=true
  stage='timeouts';await client.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s'; SET LOCAL transaction_timeout='10s'")
  stage='identity_and_permissions';assertions=failedAssertions((await client.query(identitySql,[user,pairs[user]])).rows);ensure(assertions.length===0)
  stage='ledger';const l=await client.query(ledgerSql);ensure(l.rows?.length===1&&l.rows[0].count===56&&l.rows[0].fingerprint===ledgerFingerprint)
  stage='capabilities';const c=await client.query(capabilitySql);ensure(c.rows?.length===1&&c.rows[0].fingerprint===capabilityFingerprint)
  stage='set_local_role';await client.query('SET LOCAL ROLE '+pairs[user])
  stage='role_identity';const r=await client.query('SELECT current_user=$1 AND session_user=$2 AS verified',[pairs[user],user]);ensure(r.rows?.length===1&&r.rows[0].verified===true&&!lost)
  stage='rollback';await client.query('ROLLBACK');tx=false;rollback='ok'
 }catch(e){
  const allowed=new Set(['42501','42702','42704','42P08','28P01','28000','25006','57014','53300','08006','08P01'])
  primary={code:'BCRED_DIAGNOSTIC_FAILED',stage,sqlstate:allowed.has(e?.code)?e.code:null}
  if(stage==='identity_and_permissions'&&assertions?.length)primary.failed_assertions=assertions
 }finally{
  if(tx){if(stage==='rollback')rollback='failed';else try{await client.query('ROLLBACK');rollback='ok'}catch{rollback='failed'}}
  let timer
  try{await Promise.race([client.end(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),5000)})])}
  catch{disconnect='failed';con.stream.destroy()}finally{clearTimeout(timer)}
 }
 if(!primary&&(lost||disconnect!=='ok'))primary={code:'BCRED_DIAGNOSTIC_FAILED',stage:'disconnect',sqlstate:null}
 return {...(primary??{code:'BCRED_CONNECTION_READONLY_VERIFIED',login:user,ledger:56,mode:'session',authentication:'scram-sha-256',family:4,tls_verified:true}),business_dispatch:'not_reached',read_only:true,cleanup:{rollback,disconnect}}
}
async function main(){
 const [mode,pin,user,...extra]=process.argv.slice(2);let stage='manifest'
 try{
  await verifyBundle(pin);stage='arguments';ensure(!extra.length&&['--check-config','--probe'].includes(mode)&&Object.hasOwn(pairs,user))
  stage='configuration';const config=await privateConfig('/home/developer/.beyuno-credentials/'+user+'.json'),options=await optionsFor(config,user,process.env)
  if(mode==='--check-config'){console.log(JSON.stringify({code:'BCRED_LOCAL_CONFIG_VERIFIED',authenticated:false,sql:'not_reached'}));return}
  stage='runtime';const require=createRequire(fileURLToPath(new URL('package.json',root)));ensure(require('pg/package.json').version==='8.23.1')
  const result=await diagnose(new RestrictedClient(options),user);console.log(JSON.stringify(result));if(result.code!=='BCRED_CONNECTION_READONLY_VERIFIED')process.exitCode=1
 }catch{console.log(JSON.stringify({code:'BCRED_DIAGNOSTIC_FAILED',stage,business_dispatch:'not_reached'}));process.exitCode=1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main()
