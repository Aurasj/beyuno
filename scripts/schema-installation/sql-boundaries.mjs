// Packaging only. Keep every source byte except the two outer transaction statements.
export function sqlStatements(sql){
 const statements=[];let start=null,i=0
 const fail=()=>{throw Error('SCHEMA_SQL_BOUNDARY_REJECTED')}
 while(i<sql.length){
  const c=sql[i],next=sql[i+1]
  if(/\s/.test(c)){i++;continue}
  if(c==='-'&&next==='-'){const end=sql.indexOf('\n',i+2);i=end<0?sql.length:end+1;continue}
  if(c==='/'&&next==='*'){
   let depth=1;i+=2
   while(i<sql.length&&depth){if(sql.slice(i,i+2)==='/*'){depth++;i+=2}else if(sql.slice(i,i+2)==='*/'){depth--;i+=2}else i++}
   if(depth)fail();continue
  }
  if(start===null)start=i
  if(c==="'"||c==='"'){
   const quote=c,escaped=quote==="'"&&/[eE]/.test(sql[i-1]??'')&&!/[\w$]/.test(sql[i-2]??'');let closed=false;i++
   while(i<sql.length){if(escaped&&sql[i]==='\\'){i+=2;continue}if(sql[i]===quote){if(sql[i+1]===quote){i+=2;continue}i++;closed=true;break}i++}
   if(!closed)fail();continue
  }
  if(c==='$'&&!/[\w$]/.test(sql[i-1]??'')){
   const tag=/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/.exec(sql.slice(i))?.[0]
   if(tag){const end=sql.indexOf(tag,i+tag.length);if(end<0)fail();i=end+tag.length;continue}
  }
  if(c===';'){statements.push({start,end:i+1,text:sql.slice(start,i+1)});start=null}
  i++
 }
 if(start!==null)fail()
 return statements
}
export function transactionBody(source){
 const statements=sqlStatements(source),first=statements[0],last=statements.at(-1)
 if(statements.length<3||!/^begin\s*;$/i.test(first.text)||!/^commit\s*;$/i.test(last.text))throw Error('SCHEMA_TRANSACTION_BOUNDARY_REJECTED')
 if(statements.slice(1,-1).some(s=>/^(?:begin|commit|rollback|savepoint|release|end)\b|^(?:start|prepare)\s+transaction\b/i.test(s.text)))throw Error('SCHEMA_NESTED_TRANSACTION_REJECTED')
 return source.slice(0,first.start)+source.slice(first.end,last.start)+source.slice(last.end)
}
export function verifierBlock(sql,tag,marker){
 if(!/^[a-z0-9_]+$/i.test(tag)||! /^[A-Z0-9_]+$/.test(marker))throw Error('SCHEMA_VERIFIER_ARGUMENT')
 const statements=sqlStatements(sql),blocks=statements.filter(s=>s.text.startsWith('do $'+tag+'$'))
 const markers=statements.filter(s=>s.text.startsWith("select '"+marker+"'"))
 if(blocks.length!==1||markers.length!==1||blocks[0].end>markers[0].start||!blocks[0].text.endsWith('end $'+tag+'$;'))throw Error('SCHEMA_VERIFIER_BOUNDARY_REJECTED')
 return blocks[0].text+'\n'
}
export function beforeReadOnlyRollback(sql,addition){
 const statements=sqlStatements(sql),last=statements.at(-1)
 if(!/^begin\s+isolation level repeatable read read only\s*;$/i.test(statements[0]?.text)||!/^rollback\s*;$/i.test(last?.text))throw Error('SCHEMA_READONLY_BOUNDARY_REJECTED')
 return sql.slice(0,last.start)+addition+sql.slice(last.start)
}
export function advanceVerifier(sql,from,to,before,after){
 if(!/^[A-Z0-9]+$/.test(from)||! /^[A-Z0-9]+$/.test(to)||Math.abs(after-before)!==1)throw Error('SCHEMA_VERIFIER_STAGE_ARGUMENT')
 const body=verifierBlock(sql,'verify',from+'_READONLY_VERIFIED')
 const count='schema_migrations)<>'+before
 if(body.split(count).length!==2)throw Error('SCHEMA_VERIFIER_LEDGER_BOUNDARY')
 // Match only diagnostics with ONE quote at either end. Source SQL embedded as
 // a SQL literal has doubled quotes and must remain entirely byte-identical.
 const renamed=body.replace(new RegExp("raise exception '"+from+"(_[A-Z0-9_]+)';",'g'),(_,suffix)=>"raise exception '"+to+suffix+"';").replace(count,'schema_migrations)<>'+after)
 const marker=`select '${from}_READONLY_VERIFIED' as code,${before} as ledger;`
 const statements=sqlStatements(sql),result=[];let offset=0,blocks=0,markers=0
 for(const s of statements){
  result.push(sql.slice(offset,s.start))
  if(s.text===body.trimEnd()){result.push(renamed.trimEnd());blocks++}
  else if(s.text===marker){result.push(`select '${to}_READONLY_VERIFIED' as code,${after} as ledger;`);markers++}
  else result.push(s.text)
  offset=s.end
 }
 if(blocks!==1||markers!==1)throw Error('SCHEMA_VERIFIER_STAGE_BOUNDARY')
 result.push(sql.slice(offset));return result.join('')
}
