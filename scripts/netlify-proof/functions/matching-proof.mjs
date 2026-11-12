// Keep file-URL-relative modules external to entry-point transformation. The
// official packager can inline static imports and relocate import.meta.url.
const {runBoundedSolver,validateResult}=await import(new URL('../../matching-worker-core.mjs',import.meta.url).href)
const {localProof,json,metrics,syntheticGraph,packageDigest}=await import(new URL('../shared.mjs',import.meta.url).href)
// Actual Netlify v2 Request -> Response shape, deliberately refused on hosting.
export default async function matchingProof(request){
  if(!localProof(request))return json({code:'LOCAL_PROOF_ONLY'},403)
  const start=performance.now(),cpu=process.cpuUsage()
  try{
    const text=await request.text()
    if(text.length>100)return json({code:'PROOF_INPUT_REJECTED'},400)
    const options=JSON.parse(text)
    if(Object.keys(options).join(',')!=='size')return json({code:'PROOF_INPUT_REJECTED'},400)
    const graph=syntheticGraph(options.size),before=await packageDigest()
    const envelope=await runBoundedSolver(graph),result=validateResult(graph,envelope)
    if(before!==await packageDigest())throw Error('package_changed')
    return json({status:'LOCAL_MATCHING_PROOF_PASSED',size:options.size,pair_count:result.pairs.length,
      reference:envelope.reference,child_reported_rss_bytes:envelope.metrics.rss_bytes,
      child_solver_ms:envelope.metrics.solver_ms,package_digest:before,...metrics(start,cpu)})
  }catch{return json({code:'LOCAL_MATCHING_PROOF_FAILED'},422)}
}
