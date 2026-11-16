// Invoked only by the local loopback TLS qualification. Never reads owner keys.
import {readFile} from 'node:fs/promises'
import {Client} from 'pg'
import {Socket} from 'node:net'
import {TLSSocket} from 'node:tls'
import {RestrictedClient} from '../../scripts/serverless/postgres.mjs'
const config=JSON.parse(await readFile(process.argv[2],'utf8'))
// Route this synthetic DNS name ONLY to our loopback fixture. The actual
// pg/tls stack still receives localhost as host/SNI/certificate identity.
// This is a real TCP Socket, never a fabricated TLS stream or certificate.
class LoopbackSocket extends Socket{connect(port,host){if(host!=='localhost')throw Error('FIXTURE_ROUTE_REJECTED');return super.connect(port,'127.0.0.1')}}
config.stream=()=>new LoopbackSocket()
const C=config.raw?Client:RestrictedClient;delete config.raw
const client=new C(config);client.on('error',()=>{})
let result
try{await client.connect();const s=client.connection.stream;result={connected:true,tlsSocket:s instanceof TLSSocket,encryptedProperty:s.encrypted===true?'true':s.encrypted===undefined?'undefined':'other',authorized:s.authorized===true,servername:s.servername??null,legacyGuardWouldAccept:s.encrypted===true&&s.servername===config.host,runtime:globalThis.Deno?.version?.deno??process.versions.node}}
catch(error){result={connected:false,stage:client.transportStage?.(error)??'raw_rejected',errorCode:['ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','28P01'].includes(error?.code)?error.code:'OTHER',errorKind:['Error','TypeError','PermissionDenied','InvalidData','ConnectionRefused'].includes(error?.name)?error.name:'OTHER',runtime:globalThis.Deno?.version?.deno??process.versions.node}}
finally{const events=[];for(const event of ['end','close','finish','error'])client.connection.stream.on(event,()=>events.push(event));client.connection.on('end',()=>events.push('connection_end'));let timer;result.cleanup=await Promise.race([client.end().then(()=>true,()=>false),new Promise(resolve=>{timer=setTimeout(()=>{result.streamBeforeForcedClose={destroyed:client.connection.stream.destroyed,writable:client.connection.stream.writable,readable:client.connection.stream.readable};client.connection.stream.destroy();resolve(false)},1500)})]);clearTimeout(timer);result.shutdownEvents=events}
console.log(JSON.stringify(result))
