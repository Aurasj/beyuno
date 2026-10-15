// Server-only. Never import into React. Original bytes are never persisted.
import sharp from 'sharp'
import {MAX_BYTES} from './limits.mjs'
export {MAX_BYTES} from './limits.mjs'
export const MAX_PIXELS = 16_000_000
export const MAX_DIMENSION = 8192
sharp.cache(false)
sharp.concurrency(1)
const crcTable=Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1
  return n>>>0
})
function validatePng(input) {
  // libvips can decode PNG pixels even when the final IEND is truncated.
  // Require complete framing and CRCs, including metadata chunks, before decode.
  let offset=8,count=0,seenData=false
  while(offset<input.length){
    if(++count>4096||offset+12>input.length)throw Error('invalid_image')
    const length=input.readUInt32BE(offset),end=offset+12+length
    if(end>input.length)throw Error('invalid_image')
    const type=input.toString('ascii',offset+4,offset+8)
    if(!/^[A-Za-z]{4}$/.test(type)||type==='acTL'||(count===1&&(type!=='IHDR'||length!==13)))throw Error('invalid_image')
    let crc=0xffffffff
    for(let i=offset+4;i<end-4;i++)crc=crcTable[(crc^input[i])&255]^(crc>>>8)
    if(((crc^0xffffffff)>>>0)!==input.readUInt32BE(end-4))throw Error('invalid_image')
    if(type==='IDAT')seenData=true
    if(type==='IEND'){
      if(length!==0||end!==input.length||!seenData)throw Error('invalid_image')
      return
    }
    offset=end
  }
  throw Error('invalid_image')
}
export async function normalizePhoto(input) {
  if (!Buffer.isBuffer(input) || !input.length || input.length > MAX_BYTES) throw Error('invalid_image')
  const jpeg = input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff
  const png = input.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
  const webp = input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP'
  if (!jpeg && !png && !webp) throw Error('invalid_image')
  if(png)validatePng(input)
  if(webp&&(input.length<12||input.readUInt32LE(4)+8!==input.length))throw Error('invalid_image')
  const image = sharp(input, {failOn:'warning', limitInputPixels:MAX_PIXELS, sequentialRead:true})
  const metadata = await image.metadata()
  if (!['jpeg','png','webp'].includes(metadata.format) || (metadata.pages ?? 1) !== 1 ||
      !metadata.width || !metadata.height || metadata.width > MAX_DIMENSION || metadata.height > MAX_DIMENSION) throw Error('invalid_image')
  // No keepMetadata/withMetadata: output drops original EXIF/GPS/ICC/XMP/IPTC.
  const output = await image.rotate().resize(2048,2048,{fit:'inside',withoutEnlargement:true})
    .flatten({background:'#ffffff'}).jpeg({quality:85,progressive:false}).timeout({seconds:5}).toBuffer()
  if (!output.length || output.length > MAX_BYTES) throw Error('invalid_image')
  return output
}
