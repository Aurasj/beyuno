// Frankfurt Supabase Edge photo normalizer. No disk, Sharp subprocess, external
// compute hop, or provider credentials are used by this processor.
import {
  AlphaAction,
  ColorSpace,
  FilterType,
  ImageMagick,
  ImageMagickInfo,
  initializeImageMagickx64,
  MagickColors,
  MagickFormat,
  MagickReadSettings,
  ResourceLimits,
} from '@imagemagick/magick-wasm'

const MAX_BYTES = 5_000_000
const MAX_PIXELS = 16_000_000
const MAX_DIMENSION = 8192
const OUTPUT_DIMENSION = 2048
const MAX_OUTPUT_BYTES = 5_000_000
const MAX_WALL_MS = 1800
const WASM_URL = import.meta.resolve('@imagemagick/magick-wasm/x64/magick.wasm')
let initialization
let active = false

function readU32BE(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16)
    | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}
function readU32LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8)
    | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
}
function ascii(bytes, offset, length) {
  let value = ''
  for (let i = 0; i < length; i++) value += String.fromCharCode(bytes[offset + i])
  return value
}

function validateStaticPng(bytes) {
  const signature = [137,80,78,71,13,10,26,10]
  if (bytes.length < 33 || signature.some((v,i) => bytes[i] !== v)) return false
  let offset = 8, ended = false
  while (offset + 12 <= bytes.length) {
    const length = readU32BE(bytes, offset)
    if (length > bytes.length - offset - 12) return false
    const kind = ascii(bytes, offset + 4, 4)
    if (kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT') return false
    offset += length + 12
    if (kind === 'IEND') {
      ended = length === 0 && offset === bytes.length
      break
    }
  }
  return ended
}

function validateStaticWebp(bytes) {
  if (bytes.length < 20 || ascii(bytes,0,4) !== 'RIFF'
    || ascii(bytes,8,4) !== 'WEBP' || readU32LE(bytes,4) + 8 !== bytes.length) return false
  let offset = 12, ended = false
  while (offset + 8 <= bytes.length) {
    const kind = ascii(bytes,offset,4), length = readU32LE(bytes,offset+4)
    if (length > bytes.length - offset - 8) return false
    const data = offset + 8
    if (kind === 'ANIM' || kind === 'ANMF') return false
    // VP8X animation feature flag (bit 1) is forbidden.
    if (kind === 'VP8X' && length >= 10 && (bytes[data] & 0x02) !== 0) return false
    offset = data + length + (length & 1)
  }
  ended = offset === bytes.length
  return ended
}

function validateJpegEnvelope(bytes) {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8
    && bytes[bytes.length-2] === 0xff && bytes[bytes.length-1] === 0xd9
}

function containsJpegMetadata(bytes) {
  let offset = 2
  while (offset + 4 <= bytes.length - 2) {
    if (bytes[offset] !== 0xff) return true
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xda) return false // Start of scan: no later header metadata.
    if (marker === 0xd9) return false
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) return true
    const length = (bytes[offset] << 8) | bytes[offset+1]
    if (length < 2 || offset + length > bytes.length) return true
    // APP1..APP15 and COM are stripped; retain only the harmless JFIF APP0.
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) return true
    offset += length
  }
  return true
}

async function initialize() {
  if (!initialization) {
    initialization = (async () => {
      const wasm = await Deno.readFile(new URL(WASM_URL))
      try {
        await initializeImageMagickx64(wasm)
      } finally {
        wasm.fill(0)
      }
      applyResourceLimits()
    })().catch(error => {
      initialization = undefined
      throw error
    })
  }
  await initialization
  applyResourceLimits()
}

function applyResourceLimits() {
  // Fail closed rather than spilling image data to a filesystem or allowing
  // ImageMagick to allocate unbounded native memory.
  ResourceLimits.memory = 160n * 1024n * 1024n
  ResourceLimits.disk = 0n
  ResourceLimits.area = BigInt(MAX_PIXELS)
  ResourceLimits.width = BigInt(MAX_DIMENSION)
  ResourceLimits.height = BigInt(MAX_DIMENSION)
  ResourceLimits.listLength = 1n
  ResourceLimits.maxMemoryRequest = 128n * 1024n * 1024n
  ResourceLimits.maxProfileSize = 2n * 1024n * 1024n
  ResourceLimits.time = 2n
}

function checkAbort(signal) {
  if (signal?.aborted) throw Error('PHOTO_PROCESSING_INTERRUPTED')
}

export async function initializePhotoWasmRuntime() { await initialize() }

export function photoWasmLimits() {
  return {
    runtime: 'supabase-edge-wasm',
    region: 'eu-central-1',
    maxInputBytes: MAX_BYTES,
    maxPixels: MAX_PIXELS,
    maxDimension: MAX_DIMENSION,
    maxOutputDimension: OUTPUT_DIMENSION,
    maxOutputBytes: MAX_OUTPUT_BYTES,
    memoryBytes: 160 * 1024 * 1024,
    diskBytes: 0,
    timeSeconds: 2,
    concurrencyPerIsolate: 1,
  }
}

export function createWasmPhotoProcessor({ clock = () => performance.now() } = {}) {
  return async function processPhotoWasm(input, { signal } = {}) {
    if (active) throw Error('PHOTO_PROCESSING_BUSY')
    if (!(input instanceof Uint8Array) || input.length < 12 || input.length > MAX_BYTES)
      throw Error('PHOTO_PROCESSING_INPUT_REJECTED')
    active = true
    let output
    try {
      await initialize()
      checkAbort(signal)
      const bytes = input
      const png = validateStaticPng(bytes)
      const webp = validateStaticWebp(bytes)
      const jpeg = validateJpegEnvelope(bytes)
      if (!png && !webp && !jpeg) throw Error('PHOTO_PROCESSING_FORMAT_REJECTED')

      const settings = new MagickReadSettings({
        frameIndex: 0,
        frameCount: 1,
        syncImageWithExifProfile: true,
      })
      const started = clock()
      const info = ImageMagickInfo.create(bytes, settings)
      if (![MagickFormat.Jpeg,MagickFormat.Png,MagickFormat.WebP].includes(info.format))
        throw Error('PHOTO_PROCESSING_FORMAT_REJECTED')
      if (!Number.isInteger(info.width) || !Number.isInteger(info.height)
        || info.width < 1 || info.height < 1
        || info.width > MAX_DIMENSION || info.height > MAX_DIMENSION
        || info.width * info.height > MAX_PIXELS)
        throw Error('PHOTO_PROCESSING_DIMENSIONS_REJECTED')
      checkAbort(signal)

      output = ImageMagick.read(bytes, settings, image => {
        let warning = false
        image.onWarning = () => { warning = true }
        image.autoOrient()
        if (image.width < 1 || image.height < 1
          || image.width > MAX_DIMENSION || image.height > MAX_DIMENSION
          || image.width * image.height > MAX_PIXELS)
          throw Error('PHOTO_PROCESSING_DIMENSIONS_REJECTED')

        const scale = Math.min(1, OUTPUT_DIMENSION / Math.max(image.width,image.height))
        if (scale < 1) {
          image.resize(
            Math.max(1,Math.round(image.width*scale)),
            Math.max(1,Math.round(image.height*scale)),
            FilterType.Lanczos,
          )
        }
        image.colorSpace = ColorSpace.sRGB
        image.backgroundColor = MagickColors.White
        if (image.hasAlpha) image.alpha(AlphaAction.Remove)
        image.strip()
        image.quality = 85
        checkAbort(signal)
        const jpegBytes = image.write(MagickFormat.Jpeg, data => new Uint8Array(data))
        if (warning) throw Error('PHOTO_PROCESSING_DECODE_WARNING')
        return jpegBytes
      })

      checkAbort(signal)
      if (!output || output.length < 4 || output.length > MAX_OUTPUT_BYTES
        || output[0] !== 0xff || output[1] !== 0xd8
        || output[output.length-2] !== 0xff || output[output.length-1] !== 0xd9
        || containsJpegMetadata(output))
        throw Error('PHOTO_PROCESSING_OUTPUT_REJECTED')
      if (clock() - started > MAX_WALL_MS) throw Error('PHOTO_PROCESSING_BUDGET_EXCEEDED')
      const result = new Uint8Array(output)
      return result
    } finally {
      output?.fill(0)
      active = false
    }
  }
}
