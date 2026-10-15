import test from 'node:test'
import assert from 'node:assert/strict'
import {parseRevealCommand} from '../scripts/reveal-progress-acceptance.mjs'
test('reveal acceptance requires an explicit synthetic command, without arbitrary identities or targets',()=>{
 parseRevealCommand(['--local-synthetic-reveal','acceptance'])
 for(const args of [[],['acceptance'],['--local-synthetic-reveal','acceptance','user'],['--local-synthetic-reveal','cloud']])assert.throws(()=>parseRevealCommand(args))
})
