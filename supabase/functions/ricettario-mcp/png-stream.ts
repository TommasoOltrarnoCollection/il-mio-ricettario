// Streaming PNG decoder with an integer box reduction applied row by row.
// The full-size image never exists in memory: only two filtered rows and the
// reduced output (at most 3200 px on the long side) are held. Transparent
// pixels are composed on white. Covers what photo exports use: non-interlaced,
// 8 or 16 bit grey, grey+alpha, RGB, RGBA and 8 bit palettes. Anything else
// returns null and the caller decides (small images use the generic decoder).

const samplesPerType: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const maxChunks = 20_000;

export type PngInfo = { width: number; height: number; depth: number; colorType: number; interlace: number };
export type ParsedPng = PngInfo & { palette?: Uint8Array; transparency?: Uint8Array; data: Uint8Array[] };

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Strict structure check (PNG 3rd edition): signature, IHDR first with length 13
// and only once, CRC of every chunk, one tRNS valid for the colour type, PLTE before IDAT, consecutive IDAT,
// IEND last. One validated header serves size checks, reduction and allocations.
export function parsePng(bytes: Uint8Array): ParsedPng | null {
  if (bytes.length < 57 || signature.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let info: PngInfo | undefined;
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  const data: Uint8Array[] = [];
  let idatClosed = false;
  let ended = false;
  let count = 0;
  for (let at = 8; at < bytes.length;) {
    if (ended || ++count > maxChunks || at + 12 > bytes.length) return null;
    const length = view.getUint32(at);
    if (length > 0x7fffffff || at + 12 + length > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    const critical = (bytes[at + 4] & 0x20) === 0;
    // Every chunk's CRC is checked: ancillary ones (tRNS, eXIf) also change the result.
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== view.getUint32(at + 8 + length)) return null;
    if (count === 1 && (type !== "IHDR" || length !== 13)) return null;
    if (type === "IHDR") {
      if (count !== 1) return null;
      const header = new DataView(body.buffer, body.byteOffset, 13);
      info = { width: header.getUint32(0), height: header.getUint32(4), depth: body[8], colorType: body[9], interlace: body[12] };
      if (!info.width || !info.height || body[10] !== 0 || body[11] !== 0 || info.interlace > 1) return null;
    } else if (type === "PLTE") {
      if (palette || data.length || length % 3 || length === 0 || length > 768) return null;
      palette = body;
    } else if (type === "tRNS") {
      const colorType = info?.colorType;
      const expected = colorType === 0 ? length === 2 : colorType === 2 ? length === 6
        : colorType === 3 ? Boolean(palette) && length <= palette!.length / 3 : false;
      if (data.length || transparency || !expected) return null;
      transparency = body;
    } else if (type === "IDAT") {
      if (idatClosed) return null;
      data.push(body);
    } else if (type === "IEND") {
      if (length !== 0) return null;
      ended = true;
    } else if (critical) {
      return null; // Unknown critical chunk.
    }
    if (type !== "IDAT" && data.length) idatClosed = true;
    at += 12 + length;
  }
  if (!info || !ended || !data.length) return null;
  return { ...info, palette, transparency, data };
}

export function pngInfo(bytes: Uint8Array): PngInfo | null {
  const parsed = parsePng(bytes);
  return parsed
    ? { width: parsed.width, height: parsed.height, depth: parsed.depth, colorType: parsed.colorType, interlace: parsed.interlace }
    : null;
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export async function decodePngReduced(bytes: Uint8Array | ParsedPng, factor: number): Promise<ImageData | null> {
  const png = bytes instanceof Uint8Array ? parsePng(bytes) : bytes;
  if (!png) throw new Error("invalid png");
  if (png.interlace !== 0) return null;
  const { width, height, depth, colorType } = png;
  const samples = samplesPerType[colorType];
  if (!samples || !(depth === 8 || (depth === 16 && colorType !== 3))) return null;
  const sampleBytes = depth / 8;
  const bpp = samples * sampleBytes;
  const stride = width * bpp;
  const palette = png.palette;
  const alphaTable = png.transparency;
  if (colorType === 3 && !palette) return null;
  // Single transparent colour for grey (type 0) and RGB (type 2), compared at full depth.
  const sampleAt = (line: Uint8Array, at: number) => depth === 16 ? (line[at] << 8) | line[at + 1] : line[at];
  const keyColour = alphaTable && (colorType === 0 && alphaTable.length === 2 || colorType === 2 && alphaTable.length === 6)
    ? Array.from({ length: alphaTable.length / 2 }, (_, i) => ((alphaTable[i * 2] << 8) | alphaTable[i * 2 + 1]) & (depth === 16 ? 0xffff : 0xff))
    : null;

  const k = Math.max(1, Math.floor(factor));
  const outWidth = Math.max(1, Math.floor(width / k));
  const outHeight = Math.max(1, Math.floor(height / k));
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const sums = new Float64Array(outWidth * 3);
  const area = k * k;

  // Two reusable row buffers (filter byte + samples); the previous row starts as zeros.
  let current = new Uint8Array(stride + 1);
  let before = new Uint8Array(stride + 1);
  let filled = 0;
  let row = 0;

  const consume = () => {
    const filter = current[0];
    const line = current.subarray(1);
    const previous = before.subarray(1);
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? line[i - bpp] : 0;
      const up = previous[i];
      const upLeft = i >= bpp ? previous[i - bpp] : 0;
      switch (filter) {
        case 0: break;
        case 1: line[i] = (line[i] + left) & 255; break;
        case 2: line[i] = (line[i] + up) & 255; break;
        case 3: line[i] = (line[i] + ((left + up) >> 1)) & 255; break;
        case 4: line[i] = (line[i] + paeth(left, up, upLeft)) & 255; break;
        default: throw new Error("filter");
      }
    }
    if (row < outHeight * k) {
      for (let x = 0; x < outWidth * k; x++) {
        const at = x * bpp;
        let r: number, g: number, b: number, a = 255;
        if (colorType === 3) {
          const index = line[at];
          r = palette![index * 3] ?? 0;
          g = palette![index * 3 + 1] ?? 0;
          b = palette![index * 3 + 2] ?? 0;
          a = alphaTable && index < alphaTable.length ? alphaTable[index] : 255;
        } else {
          if (keyColour) {
            const match = colorType === 0
              ? sampleAt(line, at) === keyColour[0]
              : sampleAt(line, at) === keyColour[0] && sampleAt(line, at + sampleBytes) === keyColour[1] &&
                sampleAt(line, at + 2 * sampleBytes) === keyColour[2];
            if (match) a = 0;
          }
          // 16 bit samples keep their most significant byte.
          r = line[at];
          if (colorType === 0 || colorType === 4) {
            g = b = r;
            if (colorType === 4) a = line[at + sampleBytes];
          } else {
            g = line[at + sampleBytes];
            b = line[at + 2 * sampleBytes];
            if (colorType === 6) a = line[at + 3 * sampleBytes];
          }
        }
        if (a !== 255) {
          r = (r * a + 255 * (255 - a)) / 255;
          g = (g * a + 255 * (255 - a)) / 255;
          b = (b * a + 255 * (255 - a)) / 255;
        }
        const slot = ((x / k) | 0) * 3;
        sums[slot] += r;
        sums[slot + 1] += g;
        sums[slot + 2] += b;
      }
      if ((row + 1) % k === 0) {
        const base = ((row + 1) / k - 1) * outWidth * 4;
        for (let x = 0; x < outWidth; x++) {
          out[base + x * 4] = Math.round(sums[x * 3] / area);
          out[base + x * 4 + 1] = Math.round(sums[x * 3 + 1] / area);
          out[base + x * 4 + 2] = Math.round(sums[x * 3 + 2] / area);
          out[base + x * 4 + 3] = 255;
        }
        sums.fill(0);
      }
    }
    [current, before] = [before, current];
    row++;
  };

  const stream = new Blob(png.data as BlobPart[]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  // Reads to the end of the zlib stream (its checksum is verified by the
  // decompressor) and refuses any data beyond the declared rows.
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (row >= height && value.length) {
      await reader.cancel().catch(() => {});
      throw new Error("extra data");
    }
    let offset = 0;
    while (offset < value.length) {
      if (row >= height) {
        await reader.cancel().catch(() => {});
        throw new Error("extra data");
      }
      const take = Math.min(stride + 1 - filled, value.length - offset);
      current.set(value.subarray(offset, offset + take), filled);
      filled += take;
      offset += take;
      if (filled === stride + 1) {
        consume();
        filled = 0;
      }
    }
  }
  if (row < height || filled) throw new Error("truncated");
  return { data: out, width: outWidth, height: outHeight, colorSpace: "srgb" } as unknown as ImageData;
}
