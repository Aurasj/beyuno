import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {parseMessagingCommand,validatePage,sendSql} from '../scripts/messaging-acceptance.mjs'
test('messaging CLI requires explicit synthetic acceptance; no arbitrary identities or remote URLs',()=>{
 for(const args of [[],['acceptance'],['--synthetic-messaging','send'],['--synthetic-messaging','acceptance',randomUUID()],['--synthetic-messaging','acceptance','postgres://cloud.invalid']])assert.throws(()=>parseMessagingCommand(args))
 assert.doesNotThrow(()=>parseMessagingCommand(['--synthetic-messaging','acceptance']))
})
test('messaging CLI rejects remote Docker before any fixture allocation',()=>{
 const r=spawnSync(process.execPath,['scripts/messaging-acceptance.mjs','--synthetic-messaging','acceptance'],{encoding:'utf8',env:{...process.env,DOCKER_HOST:'tcp://cloud.invalid:2375'},timeout:5000})
 assert.equal(r.status,1);assert.match(r.stderr,/remote_docker_override_rejected/);assert.doesNotMatch(r.stdout,/messages|body|sender/)
})
test('anonymous page contract accepts only opaque IDs and self/other sender designations',()=>{
 assert.doesNotThrow(()=>validatePage({messages:[{id:randomUUID(),body:'Synthetic',sender:'other',created_at:new Date().toISOString()}],next_cursor:null}))
 assert.doesNotThrow(()=>validatePage({messages:[],next_cursor:null}))
})
test('page contract rejects identity, vote, receipt, ordering and duplicate-message leaks',()=>{
 const m={id:randomUUID(),body:'Synthetic',sender:'self',created_at:new Date().toISOString()}
 for(const k of ['sender_id','user_id','email','vote','sequence','client_request_id'])assert.throws(()=>validatePage({messages:[{...m,[k]:'unexpected'}],next_cursor:null}))
 assert.throws(()=>validatePage({messages:[{...m,sender:randomUUID()}],next_cursor:null}))
 assert.throws(()=>validatePage({messages:[m,m],next_cursor:null}))
 assert.throws(()=>validatePage({messages:[],next_cursor:'1'}))
})
test('fixture send SQL quotes text literally without permitting sender or clock arguments',()=>{
 const c=randomUUID(),k=randomUUID(),body="Synthetic ');select 1;--\nUnicode 🐈"
 assert.equal(sendSql(c,body,k),`select public.send_message('${c}','Synthetic '');select 1;--\nUnicode 🐈','${k}');`)
})
