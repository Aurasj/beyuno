import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCommand,restrictedDirectory} from '../scripts/chat-local-acceptance.mjs'
import {unlink,rmdir} from 'node:fs/promises'
import {writeRestrictedFile} from '../scripts/local-credentials.mjs'
import {join} from 'node:path'
import {checkLocalConfig,LOCAL_API} from '../scripts/chat-local-fixture.mjs'
test('local chat harness rejects implicit activation and extra identity/clock arguments',()=>{
 parseCommand(['--local-synthetic-chat','acceptance'])
 for(const args of [[],['acceptance'],['--local-synthetic-chat','acceptance','user'],['--local-synthetic-chat','publish']])assert.throws(()=>parseCommand(args))
})
test('chat harness rejects Cloud, alternate hosts and missing local publishable configuration',()=>{
 for(const url of ['http://127.0.0.1:54321','https://example.supabase.co','https://127.0.0.1:55321','http://127.0.0.1:55321/rest/v1/','http://127.0.0.1:55321/?redirect=remote','http://127.0.0.1:55321@evil.example','http://localhost:55321','http://127.0.0.1:55322',LOCAL_API+'/'])assert.throws(()=>checkLocalConfig({VITE_SUPABASE_URL:url,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'}))
 assert.throws(()=>checkLocalConfig({VITE_SUPABASE_URL:LOCAL_API}))
 for(const key of ['sb_secret_forbidden','not-a-public-key',`x.${Buffer.from(JSON.stringify({role:'service_role'})).toString('base64url')}.x`])assert.throws(()=>checkLocalConfig({VITE_SUPABASE_URL:LOCAL_API,VITE_SUPABASE_PUBLISHABLE_KEY:key}))
 assert.equal(checkLocalConfig({VITE_SUPABASE_URL:LOCAL_API,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'}).url,LOCAL_API)
})
test('temporary credential directory verifies platform owner permissions before writes',async()=>{
 const dir=await restrictedDirectory(),file=join(dir,'test.txt')
 try{await writeRestrictedFile(file,'No credentials in this permissions test.')}finally{await unlink(file).catch(()=>{});await rmdir(dir)}
})
