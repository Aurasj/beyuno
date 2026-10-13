// Deterministic scheduling analysis only; not a database clock or publisher.
export function localBoundary(date) {
 const [year,month,day]=date.split('-').map(Number)
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.UTC(year,month-1,day)))throw Error('round_date')
 const target=Date.UTC(year,month-1,day,20)
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
 let result=target
 for(let n=0;n<3;n++) {
  const p=Object.fromEntries(fmt.formatToParts(new Date(result)).map(v=>[v.type,v.value]))
  const local=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute),Number(p.second))
  result+=target-local
 }
 return result
}
export const nextDate=date=>new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10)
export function modelDays(initialDate,delaysSeconds,{leadSeconds=10}={}) {
 if(!Number.isFinite(leadSeconds)||leadSeconds<0||delaysSeconds.some(s=>!Number.isFinite(s)||s<0))throw Error('model_delay')
 let date=initialDate,legacyActivation,previousFixedE;const days=[]
 for(const delay of delaysSeconds) {
  const target=localBoundary(date)
  legacyActivation=Math.max(target+delay*1000,legacyActivation===undefined?target:legacyActivation+86400000)+leadSeconds*1000
  const a=target+(delay+leadSeconds)*1000,e=localBoundary(nextDate(date))
  if(previousFixedE!==undefined&&a<previousFixedE)throw Error('model_overlap')
  days.push({date,fixed_activation:a,fixed_expiration:e,fixed_seconds:(e-a)/1000,legacy_activation:legacyActivation,legacy_delay_seconds:(legacyActivation-target)/1000})
  previousFixedE=e;date=nextDate(date)
 }
 return days
}
