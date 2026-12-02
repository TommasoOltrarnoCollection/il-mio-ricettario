import { ImageMagick, initializeImageMagick, MagickFormat, MagickGeometry, MagickImageInfo, MagickReadSettings } from 'npm:@imagemagick/magick-wasm@0.0.46'

const maxBytes = 10 * 1024 * 1024
let initialized: Promise<void> | undefined

export async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) throw new Error('Dati mancanti')
  const reader = body.getReader()
  const pieces: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new Error('Dimensione massima superata')
      }
      pieces.push(part.value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const piece of pieces) {
    bytes.set(piece, offset)
    offset += piece.byteLength
  }
  return bytes
}

export function isFileOrigin(rawUrl: string, extraHosts: readonly string[] = []) {
  try {
    const url = new URL(rawUrl)
    const host = url.hostname
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (host.endsWith('.oaiusercontent.com') ||
       /^oaisd[a-z0-9]+\.blob\.core\.windows\.net$/.test(host) ||
       /^oaisd[a-z0-9-]+\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(host) || extraHosts.includes(host))
  } catch { return false }
}

export async function downloadPhoto(rawUrl: string, extraHosts: readonly string[] = [], request = fetch) {
  if (!isFileOrigin(rawUrl, extraHosts)) throw new Error('Usa un file immagine allegato o selezionato in ChatGPT')
  const response = await request(rawUrl, {redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(15_000)})
    .catch(() => { throw new Error('File ChatGPT non raggiungibile. Selezionalo di nuovo.') })
  if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('Foto non disponibile o superiore a 10 MiB')
  }
  return await readLimited(response.body,maxBytes)
}

export async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(hash, byte => byte.toString(16).padStart(2,'0')).join('')
}

export function imageType(bytes: Uint8Array) {
  if (bytes.length >= 24 && [137,80,78,71,13,10,26,10].every((value, i) => bytes[i] === value)) {
    return {mime:'image/png', extension:'png', format:MagickFormat.Png}
  }
  if (bytes.length >= 24 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return {mime:'image/jpeg', extension:'jpg', format:MagickFormat.Jpeg}
  }
  if (bytes.length >= 24) {
    const header = new DataView(bytes.buffer,bytes.byteOffset,12)
    if (header.getUint32(0) === 0x52494646 && header.getUint32(8) === 0x57454250 &&
        header.getUint32(4,true) + 8 === bytes.length) {
      return {mime:'image/webp', extension:'webp', format:MagickFormat.WebP}
    }
  }
  throw new Error('Formati originali ammessi: PNG, JPEG e WebP')
}

export function initializePhotos() {
  initialized ??= Deno.readFile(new URL('./magick.wasm',import.meta.url))
    .then(wasm => initializeImageMagick(wasm).then(() => undefined))
  return initialized
}

export async function makeDerivatives(bytes: Uint8Array<ArrayBuffer>) {
  const {format} = imageType(bytes)
  await initializePhotos()
  const settings = new MagickReadSettings({format})
  const dimensions = MagickImageInfo.create(bytes,settings)
  if (dimensions.width < 480 || dimensions.height < 320 || dimensions.width > 4096 ||
      dimensions.height > 4096 || dimensions.width * dimensions.height > 8_500_000) {
    throw new Error('Dimensioni foto fuori limite: minimo 480 × 320, massimo 8,5 megapixel')
  }
  return ImageMagick.read(bytes,settings,image => {
    image.autoOrient()
    image.strip()
    const derivative = (size: number, quality: number) => {
      const geometry = new MagickGeometry(size,size)
      geometry.greater = true
      image.resize(geometry)
      image.quality = quality
      return image.write(MagickFormat.WebP, data => new Uint8Array(data))
    }
    const full = derivative(1440,83)
    const thumb = derivative(480,79)
    return {full,thumb}
  })
}
