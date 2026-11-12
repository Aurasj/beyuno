import sharp from 'sharp'
function crc32(bytes){let crc=0xffffffff;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1}return(crc^0xffffffff)>>>0}
export async function generatedImage({width=32,height=24,format='png',bytes,noise=false}={}){
  let image
  if(noise){
    const pixels=Buffer.alloc(width*height*3);let state=123456789
    for(let i=0;i<pixels.length;i++){state^=state<<13;state^=state>>>17;state^=state<<5;pixels[i]=state&255}
    image=sharp(pixels,{raw:{width,height,channels:3}})
  }else image=sharp({create:{width,height,channels:3,background:'#a994ea'}})
  const base=await image.withMetadata().toFormat(format).toBuffer()
  if(bytes===undefined)return base
  if(format!=='png'||bytes<base.length+12)throw Error('synthetic_padding_rejected')
  // A valid unknown ancillary PNG chunk; the existing decoder must strip it.
  // This exercises exact encoded-file boundaries without importing private data.
  const payload=Buffer.alloc(bytes-base.length-12,0x61),chunk=Buffer.alloc(payload.length+12)
  chunk.writeUInt32BE(payload.length);chunk.write('beYn',4);payload.copy(chunk,8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
  return Buffer.concat([base.subarray(0,-12),chunk,base.subarray(-12)])
}
export function gatewaySize(bytes){
  const base64_bytes=Math.ceil(bytes/3)*4
  return {input_bytes:bytes,base64_bytes,exceeds_decimal_6mb:base64_bytes>6_000_000,exceeds_binary_6mib:base64_bytes>6*1024*1024,
    note:'Body only, before JSON/event/header overhead; local bootstrap imposes no real gateway cap.'}
}
