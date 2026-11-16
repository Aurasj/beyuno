import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm,chmod} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {tlsScramServer} from './fixtures/tls-scram-server.mjs'
const run=promisify(execFile),proof=resolve('.local/beta-readiness/matching-tls-qualification-20261112'),deno=join(proof,'deno')
test('actual Node and Deno2.1.4 TLS/SCRAM: hostname, CA, SNI, proof and downgrade enforcement',{timeout:180000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-local-tls-'));await chmod(dir,0o700);const observations=[]
 async function openssl(args){await run('openssl',args,{cwd:dir,maxBuffer:16384})}
 async function certificate(name,issuer,hostname){await openssl(['req','-new','-newkey','rsa:2048','-nodes','-keyout',name+'.key','-out',name+'.csr','-subj','/CN='+hostname]);await writeFile(join(dir,name+'.ext'),'subjectAltName=DNS:'+hostname+'\nextendedKeyUsage=serverAuth\n');await openssl(['x509','-req','-in',name+'.csr','-CA',issuer+'.crt','-CAkey',issuer+'.key','-CAcreateserial','-days','1','-out',name+'.crt','-extfile',name+'.ext'])}
 try{
  for(const ca of ['trusted','untrusted'])await openssl(['req','-x509','-newkey','rsa:2048','-nodes','-keyout',ca+'.key','-out',ca+'.crt','-days','1','-subj','/CN=Disposable Loopback '+ca,'-addext','basicConstraints=critical,CA:TRUE'])
  await certificate('valid','trusted','localhost');await certificate('wrong-host','trusted','wrong.fixture.invalid');await certificate('wrong-ca','untrusted','localhost')
  await writeFile(join(dir,'imports.json'),JSON.stringify({imports:{pg:'npm:pg@8.23.1'}}))
  for(const runtime of ['node','deno'])for(const scenario of ['raw-valid','valid','wrong-host','wrong-ca','bad-password','bad-proof','md5','cleartext','trust']){
   const cert=['wrong-host','wrong-ca'].includes(scenario)?scenario:'valid';const server=await tlsScramServer({key:await readFile(join(dir,cert+'.key')),cert:await readFile(join(dir,cert+'.crt')),badProof:scenario==='bad-proof',auth:['md5','cleartext','trust'].includes(scenario)?scenario:'scram'})
   try{
    const config={host:'localhost',port:server.port,user:'local_fixture_login',database:'postgres',password:scenario==='bad-password'?'wrong-local-fixture-password':'local-synthetic-password-only',ssl:{ca:await readFile(join(dir,'trusted.crt'),'utf8'),rejectUnauthorized:true,servername:'localhost'},connectionTimeoutMillis:3000,query_timeout:3000,raw:scenario==='raw-valid'}
    const input=join(dir,'input.json');await writeFile(input,JSON.stringify(config),{mode:0o600})
    const script=resolve('tests/fixtures/tls-runtime-client.mjs');const args=runtime==='node'?[script,input]:['run','--no-config','--no-lock','--import-map',join(dir,'imports.json'),'--allow-read','--allow-env','--allow-net=127.0.0.1,localhost',script,input]
    const {stdout}=await run(runtime==='node'?process.execPath:deno,args,{env:{PATH:process.env.PATH,DENO_DIR:join(proof,'deno-cache'),NO_COLOR:'1'},timeout:20000,maxBuffer:32768});const value=JSON.parse(stdout.trim());const positive=['raw-valid','valid'].includes(scenario)
    await writeFile(join(proof,'runtime-progress.json'),JSON.stringify({runtime,scenario,...value,server:server.observations},null,2)+'\n',{mode:0o600})
    assert.equal(value.connected,positive,runtime+' '+scenario);assert.equal(server.observations.cleartextPasswords,0)
    if(positive){assert.equal(value.tlsSocket,true);assert.equal(value.authorized,true);assert.ok(server.observations.sni.includes('localhost'));assert.equal(server.observations.scramProofs,1);if(scenario==='valid')assert.equal(value.cleanup,true,'restricted client must observe actual disconnect');if(runtime==='deno'){assert.equal(value.runtime,'2.1.4');assert.equal(value.servername,null);assert.equal(value.encryptedProperty,'undefined');assert.equal(value.legacyGuardWouldAccept,false)}}
    if(['wrong-host','wrong-ca'].includes(scenario))assert.equal(server.observations.startups,0,'TLS failure must precede application startup')
    observations.push({runtime,scenario,...value,observedSni:server.observations.sni,scramProofs:server.observations.scramProofs,applicationStartups:server.observations.startups,passwordDowngradeMessages:server.observations.cleartextPasswords})
   }finally{await server.close()}
  }
  await writeFile(join(proof,'runtime-results.json'),JSON.stringify({status:'PASSED',loopbackOnly:true,productionCredentialsRead:false,sqlExecuted:false,observations},null,2)+'\n',{mode:0o600})
 }finally{await rm(dir,{recursive:true,force:true})}
})
