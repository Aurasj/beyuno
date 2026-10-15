import {normalizePhoto,MAX_BYTES} from './normalize.mjs'
const chunks=[];let size=0
try {
  for await (const chunk of process.stdin) {
    size+=chunk.length
    if(size>MAX_BYTES) throw Error('invalid_image')
    chunks.push(chunk)
  }
  const input=Buffer.concat(chunks)
  try {process.stdout.write(await normalizePhoto(input))} finally {input.fill(0)}
} catch {process.exitCode=1} finally {for(const chunk of chunks)chunk.fill(0)}
