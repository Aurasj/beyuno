// Deterministic research model. Not a clock provider or production authorization.
export class EpochClockModel {
 constructor({utc,monotonic,boot}) {
  this.utc=utc;this.monotonic=monotonic;this.boot=boot;this.expired=false
 }
 authorize({monotonic,boot}) {
  if(boot!==this.boot||monotonic<this.monotonic)return false
  if(monotonic-this.monotonic>=86400)this.expired=true
  return !this.expired
 }
 projectedUtc(monotonic) {return this.utc+monotonic-this.monotonic}
}
export function wallAuthorization(p,wall) {return wall>=p&&wall<p+86400}
