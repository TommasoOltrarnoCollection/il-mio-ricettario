// Streaming PNG decoder with an integer box reduction applied row by row.
// The full-size image never exists in memory: only two filtered rows and the
// reduced output (at most 3200 px on the long side) are held. Transparent
// pixels are composed on white. Covers what photo exports use: non-interlaced,
// 8 or 16 bit grey, grey+alpha, RGB, RGBA and 8 bit palettes. Anything else
// returns null and the caller decides (small images use the generic decoder).

const samplesPerType: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export type PngInfo = { width: number; height: number; depth: number; colorType: number; interlace: number };

function chunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found: Array<{ type: string; data: Uint8Array }> = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.length) throw new Error("truncated");
    found.push({ type, data: bytes.subarray(at + 8, at + 8 + length) });
    if (type === "IEND") break;
    at += 12 + length;
  }
  return found;
}

export function pngInfo(bytes: Uint8Array): PngInfo | null {
  try {
    const header = chunks(bytes).find((chunk) => chunk.type === "IHDR")?.data;
    if (!header || header.length < 13) return null;
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    return { width: view.getUint32(0), height: view.getUint32(4), depth: header[8], colorType: header[9], interlace: header[12] };
  } catch {
    return null;
  }
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export async function decodePngReduced(bytes: Uint8Array, factor: number): Promise<ImageData | null> {
  const all = chunks(bytes);
  const info = pngInfo(bytes);
  if (!info || info.interlace !== 0) return null;
  const { width, height, depth, colorType } = info;
  const samples = samplesPerType[colorType];
  if (!samples || !(depth === 8 || (depth === 16 && colorType !== 3))) return null;
  const sampleBytes = depth / 8;
  const bpp = samples * sampleBytes;
  const stride = width * bpp;
  const palette = all.find((chunk) => chunk.type === "PLTE")?.data;
  const alphaTable = all.find((chunk) => chunk.type === "tRNS")?.data;
  if (colorType === 3 && !palette) return null;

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

  const data = all.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data);
  if (!data.length) throw new Error("no data");
  const stream = new Blob(data as BlobPart[]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  while (row < height) {
    const { done, value } = await reader.read();
    if (done) break;
    let offset = 0;
    while (offset < value.length && row < height) {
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
  await reader.cancel().catch(() => {});
  if (row < height) throw new Error("truncated");
  return { data: out, width: outWidth, height: outHeight, colorSpace: "srgb" } as unknown as ImageData;
}
