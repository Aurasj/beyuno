import sharp from 'sharp'
const {processPhoto}=await import(new URL('../../private-photo/processor.mjs',import.meta.url).href)
const {MAX_BYTES}=await import(new URL('../../private-photo/limits.mjs',import.meta.url).href)
const {localProof,json,metrics}=await import(new URL('../shared.mjs',import.meta.url).href)
export default async function photoProof(request){
  if(!localProof(request))return json({code:'LOCAL_PROOF_ONLY'},403)
  const start=performance.now(),cpu=process.cpuUsage(),chunks=[]
  let bytes=0,input,output
  try{
    if(Number(request.headers.get('content-length'))>MAX_BYTES)return json({code:'PHOTO_LIMIT'},413)
    for await(const c of request.body){bytes+=c.length;if(bytes>MAX_BYTES)return json({code:'PHOTO_LIMIT'},413);chunks.push(Buffer.from(c))}
    input=Buffer.concat(chunks)
    output=await processPhoto(input,{signal:request.signal})
    const metadata=await sharp(output).metadata()
    if(metadata.format!=='jpeg'||['exif','icc','iptc','xmp'].some(k=>metadata[k]!==undefined))throw Error('output_metadata')
    return json({status:'LOCAL_PHOTO_PROOF_PASSED',input_bytes:bytes,output_bytes:output.length,
      width:metadata.width,height:metadata.height,format:metadata.format,metadata_removed:true,
      sharp_version:sharp.versions.sharp,vips_version:sharp.versions.vips,...metrics(start,cpu)})
  }catch{return json({code:'LOCAL_PHOTO_PROOF_FAILED'},422)}
  finally{input?.fill(0);output?.fill(0);for(const c of chunks)c.fill(0)}
}
