import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {parsePublicationCommand} from '../scripts/matching-synthetic-publication.mjs'
import {publicationFixture} from '../scripts/matching-synthetic-publication-fixtures.mjs'
test('synthetic publication CLI refuses arbitrary users, rounds, remote URLs and unspecified mode',()=>{
 for(const args of [[],['acceptance'],['--synthetic-publication','publish'],['--synthetic-publication','acceptance','00000000-0000-0000-0000-000000000000'],['--synthetic-publication','acceptance','postgres://cloud.invalid']])assert.throws(()=>parsePublicationCommand(args),/explicit_synthetic_publication_required/)
 assert.doesNotThrow(()=>parsePublicationCommand(['--synthetic-publication','acceptance']))
})
test('synthetic publication CLI refuses remote Docker before fixtures or privileged calls',()=>{
 const r=spawnSync(process.execPath,['scripts/matching-synthetic-publication.mjs','--synthetic-publication','acceptance'],{env:{...process.env,DOCKER_HOST:'tcp://cloud.invalid:2375'},encoding:'utf8',timeout:5000})
 assert.equal(r.status,1);assert.match(r.stderr,/remote_docker_override_rejected/)
})
test('invalid publication fixture sizes fail before allocating accounts or opening Docker',async()=>{
 for(const count of [0,27,-1,1.5,NaN])await assert.rejects(publicationFixture({count}),/publication_fixture_size/)
})
