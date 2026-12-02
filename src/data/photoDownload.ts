const supportedTypes = /^image\/(?:jpeg|png|webp|avif)(?:;|$)/i

export async function completePhoto(blob: Blob, webpRequired: boolean): Promise<boolean> {
  if (!blob.size || !supportedTypes.test(blob.type)) return false
  if (!/^image\/webp(?:;|$)/i.test(blob.type)) return !webpRequired
  if (blob.size < 20) return false
  const header = new DataView(await blob.slice(0, 12).arrayBuffer())
  return header.getUint32(0) === 0x52494646 && // RIFF
    header.getUint32(8) === 0x57454250 && // WEBP
    header.getUint32(4, true) + 8 === blob.size
}

export async function readCompletePhoto(response: Response, webpRequired: boolean): Promise<Blob> {
  if (response.status !== 200 || response.headers.has('content-range')) throw new Error('Incomplete photograph')
  const blob = await response.blob()
  const length = response.headers.get('content-length')
  if ((length !== null && !response.headers.get('content-encoding') && Number(length) !== blob.size) ||
      !await completePhoto(blob, webpRequired)) throw new Error('Invalid photograph')
  return blob
}

export async function cachedPhoto(cache: Cache, key: string, webpRequired: boolean): Promise<Blob | undefined> {
  const response = await cache.match(key)
  if (!response) return undefined
  const blob = await response.blob()
  if (response.status === 200 && !response.headers.has('content-range') && await completePhoto(blob, webpRequired)) return blob
  await cache.delete(key)
  return undefined
}
