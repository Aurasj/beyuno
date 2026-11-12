import {pathToFileURL} from 'node:url'
import {RestrictedClient as Client} from './serverless/postgres.mjs'
import {hostedConfig, createHostedTransport} from './hosted-matching/transport.mjs'
import {createMatchingBackend} from './matching-backend-adapter.mjs'
import {runDailyIteration} from './matching-daily-runner.mjs'

export function parseHostedCommand(args) {
  if (args.length !== 1 || !['--check', '--once'].includes(args[0])) throw Error('HOSTED_COMMAND_REJECTED')
  return args[0]
}
export async function hostedMain(args, env, {ClientClass = Client, configure = hostedConfig, iterate = runDailyIteration} = {}) {
  const command = parseHostedCommand(args)
  const client = new ClientClass(await configure(env))
  const transport = createHostedTransport(client)
  try {
    await client.connect()
    const check = await transport.check()
    if (command === '--check') return check
    // No scope, clock override, release flag, scheduler loop or caller SQL.
    // Tick can finalize due production conversations even with admission sealed.
    const result = await iterate({backend: createMatchingBackend({transaction: transport.transaction}), root: null, release: false})
    if (transport.uncertain) throw Error('HOSTED_OUTCOME_UNCERTAIN')
    const statuses = ['disabled','waiting','busy','completed','failed','cancelled','recovery_pending','history_blocked','prepared','retryable_failure']
    if (!statuses.includes(result?.status)) throw Error('HOSTED_RESULT_REJECTED')
    return {status: result.status, publication: 'not_dispatched'}
  } finally { await client.end() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  hostedMain(process.argv.slice(2), process.env).then(result => {
    console.log(JSON.stringify(result))
    if (['failed','retryable_failure','recovery_pending','history_blocked'].includes(result.status)) process.exitCode = 1
  }).catch(() => {
    // Neither driver errors, SQL, credential URLs nor solver data reach logs.
    console.error(JSON.stringify({code: 'HOSTED_MATCHING_NOT_CONFIRMED', action: 'stop_and_inspect_no_automatic_retry'}))
    process.exitCode = 1
  })
}
