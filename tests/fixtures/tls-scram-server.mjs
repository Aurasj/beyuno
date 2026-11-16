// Loopback-only PostgreSQL wire fixture: REAL TLS and SCRAM cryptography, no DB,
// production credentials, SQL execution or external network connections.
import net from 'node:net'
import tls from 'node:tls'
import {randomBytes,pbkdf2Sync,createHmac,createHash,timingSafeEqual} from 'node:crypto'
const i32=n=>{const b=Buffer.alloc(4);b.writeInt32BE(n);return b}
const frame=(type,body)=>Buffer.concat([Buffer.from(type),i32(body.length+4),body])
const hmac=(key,value)=>createHmac('sha256',key).update(value).digest()
export async function tlsScramServer({key,cert,password='local-synthetic-password-only',badProof=false,auth='scram'}){
 const sockets=new Set(),observations={sni:[],scramProofs:0,startups:0,cleartextPasswords:0,terminations:0,remoteClosed:0}
 const context=tls.createSecureContext({key,cert})
 const server=net.createServer(socket=>{
  sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));socket.once('data',request=>{
   if(request.length!==8||request.readInt32BE(4)!==80877103){socket.destroy();return}
   socket.write('S');const stream=new tls.TLSSocket(socket,{isServer:true,secureContext:context,SNICallback(name,done){observations.sni.push(name);done(null,context)}})
   sockets.add(stream);stream.on('close',()=>{observations.remoteClosed++;sockets.delete(stream)});stream.on('error',()=>{});let buffer=Buffer.alloc(0),startup=true,step=0,first,serverFirst,salt
   const send=(code,text='')=>stream.write(frame('R',Buffer.concat([i32(code),Buffer.from(text)])))
   const ready=()=>{send(0);stream.write(frame('S',Buffer.from('server_version\x0017.11\x00')));stream.write(frame('Z',Buffer.from('I')))}
   stream.on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk]);try{while(buffer.length>=(startup?4:5)){
     const length=buffer.readInt32BE(startup?0:1),total=length+(startup?0:1);if(buffer.length<total)return
     const type=startup?'startup':String.fromCharCode(buffer[0]),body=buffer.subarray(startup?4:5,total);buffer=buffer.subarray(total)
     if(startup){startup=false;observations.startups++;if(auth==='trust'){ready();continue}if(auth==='md5'){stream.write(frame('R',Buffer.concat([i32(5),Buffer.alloc(4)])));continue}if(auth==='cleartext'){send(3);continue}send(10,'SCRAM-SHA-256\x00\x00');continue}
     if(type==='X'){observations.terminations++;stream.end();continue}
     if(type!=='p')throw Error('unexpected_local_frame')
     if(auth!=='scram'){observations.cleartextPasswords++;throw Error('downgrade_password_released')}
     if(step++===0){const zero=body.indexOf(0);const initial=body.subarray(zero+5).toString();if(body.subarray(0,zero).toString()!=='SCRAM-SHA-256'||!initial.startsWith('n,,'))throw Error();first=initial.slice(3);const nonce=first.match(/(?:^|,)r=([^,]+)/)?.[1];if(!nonce)throw Error();salt=randomBytes(16);serverFirst=`r=${nonce}${randomBytes(18).toString('base64')},s=${salt.toString('base64')},i=4096`;send(11,serverFirst)}
     else{const final=body.toString(),without=final.slice(0,final.lastIndexOf(',p=')),proof=Buffer.from(final.slice(final.lastIndexOf(',p=')+3),'base64'),message=first+','+serverFirst+','+without,salted=pbkdf2Sync(password,salt,4096,32,'sha256'),clientKey=hmac(salted,'Client Key'),signature=hmac(createHash('sha256').update(clientKey).digest(),message),expected=Buffer.from(clientKey.map((v,i)=>v^signature[i]));if(proof.length!==expected.length||!timingSafeEqual(proof,expected)){stream.write(frame('E',Buffer.from('SFATAL\x00C28P01\x00Mlocal synthetic rejection\x00\x00')));stream.end();return}observations.scramProofs++;const serverProof=hmac(hmac(salted,'Server Key'),message);if(badProof)serverProof[0]^=1;send(12,'v='+serverProof.toString('base64'));ready()}
    }}catch{stream.destroy()}
   })
  })
 })
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 return {port:server.address().port,observations,close:async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve))}}
}
