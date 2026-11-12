// Local generated-image investigation only. NEVER used as a production processor.
// It deliberately makes no equivalence claim: unsupported CPU/memory or warning/
// framing differences keep ingress disabled; no lower pixel/byte limit is adopted.
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
export async function probeWasmImage(input,sdk,wasm){
 const start=performance.now(),cpu=process.cpuUsage()
 await sdk.initializeImageMagick(wasm)
 sdk.ResourceLimits.memory=160n*1024n*1024n;sdk.ResourceLimits.disk=0n
 // Internal transforms also allocate images; this resource cap is not a frame
 // validation rule. Full animation/framing equivalence is deliberately unproven.
 sdk.ResourceLimits.maxMemoryRequest=160n*1024n*1024n;sdk.ResourceLimits.listLength=4n
 sdk.ResourceLimits.width=8192n;sdk.ResourceLimits.height=8192n
 let output,dimensions,warning=false
 const image=sdk.MagickImage.create()
 try{
  image.onWarning=()=>{warning=true}
  image.read(input)
  dimensions={width:image.width,height:image.height}
  if(!['JPEG','PNG','WEBP'].includes(image.format)||image.width*image.height>16000000)throw Error('proof_contract')
  image.autoOrient();const geometry=new sdk.MagickGeometry(2048,2048);geometry.greater=true;image.resize(geometry)
  image.backgroundColor=sdk.MagickColors.White;image.alpha(sdk.AlphaAction.Remove);image.strip();image.quality=85
  output=image.write(sdk.MagickFormat.Jpeg,bytes=>Buffer.from(bytes))
  if(warning||!output?.length||output.length>5000000)throw Error('proof_contract')
  const usage=process.cpuUsage(cpu)
  return {normalized:output,dimensions,elapsed_ms:performance.now()-start,cpu_ms:(usage.user+usage.system)/1000,rss_bytes:process.memoryUsage().rss}
 }finally{image.dispose()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [module,file,wasm]=process.argv.slice(2)
 try{
  const sdk=await import(pathToFileURL(module)),input=await readFile(file),result=await probeWasmImage(input,sdk,await readFile(wasm))
  console.log(JSON.stringify({code:'WASM_PROOF_ONLY',dimensions:result.dimensions,output_bytes:result.normalized.length,elapsed_ms:result.elapsed_ms,cpu_ms:result.cpu_ms,rss_bytes:result.rss_bytes,equivalence:'not_established'}))
 }catch{console.log(JSON.stringify({code:'WASM_PROOF_REJECTED',equivalence:'not_established'}))}
}
