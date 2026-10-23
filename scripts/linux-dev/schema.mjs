// Explicit source-pinned ledger states only. This does not install or approve a migration.
import assert from 'node:assert/strict'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
export const privacyMigration=Object.freeze({version:'20261022010000',name:'account_privacy',sha256:'0f649c0411dbffe457b973e7c3dfa2d1172e8588fe924b3402b89eae4bb81c56'})
export const noticeMigration=Object.freeze({version:'20261022020000',name:'disclosure_photo_notice',filename:'20261022020000_disclosure_photo_notice.sql',sha256:'3b1c79d2d780affe911e3d901b56ee282323e4508c264bd30a520e58cc13c31c'})
export const chatRealtimeMigration=Object.freeze({version:'20261022030000',name:'chat_realtime_notifications',filename:'20261022030000_chat_realtime_notifications.sql',sha256:'4a3de5c08dfe0ddcb5ff7130d7f7ba0b0609965518a24d1ab2b9f80063eaa3ce'})
export const pushMigration=Object.freeze({version:'20261022040000',name:'web_push_notifications',filename:'20261022040000_web_push_notifications.sql',sha256:'1e26fe74e6cfb0ad9e05beeb35a03b41ac60100165abfd4fa9749536c177624a'})
export function approvedLedgers(migrations) {
 // Callers obtain these files through the existing byte-pinned verifiedMigrations().
 assert.equal(migrations.length,51,'original_migration_inventory_required')
 const original=migrations.map(m=>{
  assert.match(m.name,/^\d{14}_[a-z0-9_]+\.sql$/)
  return [m.name.slice(0,14),m.name.slice(15,-4),null]
 }).sort((a,b)=>a[0].localeCompare(b[0]))
 assert.equal(new Set(original.map(r=>r[0])).size,51,'duplicate_original_migration')
 assert.ok(original.every(r=>r[0]<privacyMigration.version),'unexpected_original_migration')
 const privacy=[...original,[privacyMigration.version,privacyMigration.name,privacyMigration.sha256]]
 const notice=[...privacy,[noticeMigration.version,noticeMigration.name,noticeMigration.sha256]]
 const realtime=[...notice,[chatRealtimeMigration.version,chatRealtimeMigration.name,chatRealtimeMigration.sha256]]
 return [original,privacy,notice,realtime,[...realtime,[pushMigration.version,pushMigration.name,pushMigration.sha256]]]
}
// Only source hashes, never stored SQL, leave PostgreSQL. Original source bytes
// are independently pinned; historical CLI statement splitting is not rehashed.
export const ledgerRowsSql=`select coalesce(jsonb_agg(jsonb_build_array(version,name,
 case when version in ('${privacyMigration.version}','${noticeMigration.version}','${chatRealtimeMigration.version}','${pushMigration.version}') and array_ndims(statements)=1
 and array_lower(statements,1)=1 and cardinality(statements)=1
 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') else null end)
 order by version),'[]'::jsonb) from supabase_migrations.schema_migrations`
export function assertMigrationLedger(rows,migrations) {
 assert.ok(Array.isArray(rows),'migration_ledger_required')
 const allowed=approvedLedgers(migrations)
 assert.deepEqual(rows,allowed.find(a=>a.length===rows.length),'Migration identity changed')
 return rows.length
}
export function migrationLedgerSql(migrations) {
 const allowed=approvedLedgers(migrations).map(rows=>q(JSON.stringify(rows))+'::jsonb')
 return `do $ledger$ begin if (${ledgerRowsSql}) not in (${allowed.join(',')}) then raise exception 'Migration identity changed';end if;end $ledger$;`
}
