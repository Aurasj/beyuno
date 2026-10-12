import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'

const enabled = process.env.RUN_LOCAL_MATCHING_DB_TESTS === '1'
function psql(sql, onOutput = () => {}) {
  const child = spawn('docker', ['exec','-i','supabase_db_dating-app','psql','-X','-U','postgres','-d','postgres',
    '-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq'], { stdio:['pipe','pipe','pipe'] })
  let stdout='', stderr=''
  const done = new Promise((resolve,reject) => {
    child.on('error',reject)
    child.stdout.on('data',data => { stdout+=data; onOutput(stdout) })
    child.stderr.on('data',data => { stderr+=data })
    child.on('close',code => resolve({code,stdout,stderr}))
  })
  child.stdin.end(sql)
  return done
}
function authenticated(u, sql) {
  return `select set_config('request.jwt.claims','{"sub":"${u}","role":"authenticated"}',true);
    set local role authenticated; ${sql}`
}

test('real sessions serialize profile/preference/Pause/Block/safety/snapshot races before conflicting row locks', {skip:!enabled,timeout:30000}, async () => {
  const a=randomUUID(), b=randomUUID()
  let created=false, holder
  try {
    const setup=await psql(`begin;
      insert into auth.users(id,email,email_confirmed_at,is_anonymous,raw_user_meta_data)
      select u,u::text||'@admission-race.invalid',clock_timestamp(),false,
        jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',
        (select version from public.legal_documents where document_type='terms' and is_active))
      from unnest(array['${a}'::uuid,'${b}'::uuid]) u;
      update public.profiles set first_name='Race fixture',gender='non_binary',city='Test City',onboarding_completed_at=clock_timestamp() where id in('${a}','${b}');
      insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
      select u,array['non_binary'],18,100,'figuring_out' from unnest(array['${a}'::uuid,'${b}'::uuid]) u;
      ${authenticated(a,"select public.start_matching(0,gen_random_uuid(),'second-chances-v1');")}
      commit;`)
    assert.equal(setup.code,0,setup.stderr)
    created=true
    let readyResolve
    const ready=new Promise(resolve => { readyResolve=resolve })
    // No explicit gate call: the actual frontend-style UPDATE must acquire it.
    holder=psql(`begin; ${authenticated(a,`update public.profiles set gender='man' where id=auth.uid();`)}
      select 'holder_ready'; select pg_sleep(3); rollback;`, output => {if(output.includes('holder_ready')) readyResolve()})
    await Promise.race([ready,holder.then(result=>{throw new Error(`Holder ended before race: ${result.stderr}`)})])
    const mutations=[
      authenticated(a,"update public.profiles set gender='woman' where id=auth.uid();"),
      authenticated(a,'update public.dating_preferences set max_age=99 where user_id=auth.uid();'),
      authenticated(a,'select public.pause_matching(1,gen_random_uuid());'),
      authenticated(a,`select public.block_matching_user('${b}',1,gen_random_uuid());`),
      `select private.matching_set_account_state('${a}',1,clock_timestamp(),null,false);`,
      `select private.matching_prepare_shadow((clock_timestamp() at time zone 'Europe/Bucharest')::date+1,1);`,
    ]
    const attempts=await Promise.all(mutations.map(sql=>psql(`begin; set local lock_timeout='200ms'; ${sql} rollback;`)))
    for (const result of attempts) {
      assert.notEqual(result.code,0,'contender must wait at the admission gate')
      assert.match(result.stderr,/55P03/,'lock timeout expected, never deadlock or stale row lock')
      assert.doesNotMatch(result.stderr,/40P01/)
    }
    assert.equal((await holder).code,0)
    // After the holder rolls back, concurrent legitimate edits complete. Each
    // rolls back independently: no snapshot or moderation state is left behind.
    const recovered=await Promise.all([
      psql(`begin; set local lock_timeout='5s'; ${authenticated(a,'update public.dating_preferences set max_age=98 where user_id=auth.uid();')} rollback;`),
      psql(`begin; set local lock_timeout='5s'; select private.matching_set_account_state('${a}',1,null,null,true); rollback;`),
      psql(`begin; set local lock_timeout='5s'; ${authenticated(a,'select public.pause_matching(1,gen_random_uuid());')} rollback;`),
    ])
    for(const result of recovered) assert.equal(result.code,0,result.stderr)
  } finally {
    if(holder) await holder
    if(created) {
      // Only our two successfully created random UUIDs. Never select old users.
      const cleanup=await psql(`begin; delete from auth.users where id in('${a}','${b}'); commit;
        select count(*) from auth.users where id in('${a}','${b}');`)
      assert.equal(cleanup.code,0,cleanup.stderr)
      assert.equal(cleanup.stdout.trim(),'0')
    }
  }
})
