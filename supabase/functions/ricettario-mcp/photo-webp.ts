// Server-side conversion of an approved photo to a WebP of at most 1 MiB.
// The codecs are the npm @jsquash builds. Their WebAssembly files are fetched
// once per isolate from two public mirrors of the same npm version and are
// accepted only if their SHA-256 matches the value pinned here (computed from
// the npm tarballs, whose integrity npm verifies).
import encodeWebp, { init as initWebpEncode } from "@jsquash/webp/encode.js";
import decodeWebp, { init as initWebpDecode } from "@jsquash/webp/decode.js";
import decodePng, { init as initPng } from "@jsquash/png/decode.js";
import decodeJpeg, { init as initJpeg } from "@jsquash/jpeg/decode.js";
import { simd } from "wasm-feature-detect";
import { ToolError } from "../_shared/mcp.ts";
import { decodePngReduced, type ParsedPng, parsePng } from "./png-stream.ts";

export const maxWebp = 1024 * 1024;
export const maxSourceBytes = 20 * 1024 * 1024;
// 12.6 MP (4096 x 3072, 12 MP phone photos pass). PNG is decoded as a stream and
// reduced row by row; JPEG and WebP use a fresh decoder per photo, released right
// after; resampling is done in JS (areaResize). Measured peaks: docs/ANTONINO-FOTO-DRIVE.md.
export const maxPixels = 4096 * 3072;
// Fine resize target and the generic PNG decoder's limit (interlaced or unusual PNGs).
const longSide = 1600;
const maxGenericPng = 4_000_000;
const minSide = 320;

type Wasm = { path: string; sha256: string };
export const wasm = {
  webpEncodeSimd: {
    path: "webp@1.5.0/codec/enc/webp_enc_simd.wasm",
    sha256: "39c279269ec1163b987b6d69749458e3d5b03b9585f58b6ca5455b76b504a305",
  },
  webpEncode: {
    path: "webp@1.5.0/codec/enc/webp_enc.wasm",
    sha256: "b6085bb6702f144e9dc6016d58d230b34a84976bf0d080b7390b4b4b137d6ab7",
  },
  webpDecode: {
    path: "webp@1.5.0/codec/dec/webp_dec.wasm",
    sha256: "30fb52fa2a80166d25ba7debf902218904ba1f05ccce9f959f722beff9e2f344",
  },
  png: {
    path: "png@3.1.1/codec/pkg/squoosh_png_bg.wasm",
    sha256: "263d6e658808a74b72a1a99c5cc1d619237e70c150db6e41d5d84d3d117ab9be",
  },
  jpeg: {
    path: "jpeg@1.6.0/codec/dec/mozjpeg_dec.wasm",
    sha256: "a7c4b12169817e779ff4af137981393ae924944e167ad1bd95747c9199162d3e",
  },
} satisfies Record<string, Wasm>;
const mirrors = ["https://cdn.jsdelivr.net/npm/@jsquash/", "https://unpkg.com/@jsquash/"];

export async function sha256Hex(bytes: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Exposed for tests.
export const codecSource = {
  fetch: (url: string) => fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) }),
};

// Reads a body without ever holding more than `limit` bytes.
export async function readCapped(response: Response, limit: number, tooLarge: string) {
  const reader = response.body?.getReader();
  if (!reader) throw new ToolError("Risposta vuota.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new ToolError(tooLarge);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function compile(entry: Wasm) {
  for (const mirror of mirrors) {
    try {
      const response = await codecSource.fetch(mirror + entry.path);
      if (!response.ok) continue;
      const bytes = await readCapped(response, 1024 * 1024, "Codec troppo grande.");
      if (await sha256Hex(bytes) !== entry.sha256) continue;
      return await WebAssembly.compile(bytes);
    } catch {
      // Try the next mirror.
    }
  }
  throw new ToolError("Convertitore fotografico non disponibile: riprova tra qualche minuto.");
}

let compiled: { jpeg: WebAssembly.Module; webp: WebAssembly.Module } | undefined;
let ready: Promise<void> | undefined;
export function codecs() {
  ready ??= (async () => {
    const scope = globalThis as unknown as Record<string, unknown>;
    scope.ImageData ??= class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };
    const useSimd = await simd();
    const [encoder, webp, png, jpeg] = await Promise.all([
      compile(useSimd ? wasm.webpEncodeSimd : wasm.webpEncode),
      compile(wasm.webpDecode),
      compile(wasm.png),
      compile(wasm.jpeg),
    ]);
    compiled = { jpeg, webp };
    await Promise.all([
      initWebpEncode(encoder),
      initWebpDecode(webp),
      initPng(png),
      initJpeg(jpeg),
    ]);
  })().catch((error) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

export type SourceType = "image/jpeg" | "image/png" | "image/webp";

// The content decides the format: the name and the declared type do not.
export function sniffImage(bytes: Uint8Array): SourceType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 4) === "PNG" && bytes[4] === 0x0d && bytes[5] === 0x0a) {
    return "image/png";
  }
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

// JPEG dimensions the way the decoder will see them: runs of 0xFF fill bytes are
// skipped, markers without a length are stepped over, and the scan stops at SOS
// or EOI. A file with no SOF, with more than one SOF before the scan, or with a
// segment length that is below 2 or past the end is refused (null).
function jpegSize(bytes: Uint8Array, view: DataView): { width: number; height: number } | null {
  let offset = 2;
  let found: { width: number; height: number } | null = null;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return null;
    const marker = bytes[offset++];
    if (marker === 0x00) return null;
    if (marker === 0xd9 || marker === 0xda) return found;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (found || length < 8) return null;
      const height = view.getUint16(offset + 3);
      const width = view.getUint16(offset + 5);
      if (!width || !height) return null;
      found = { height, width };
    }
    offset += length;
  }
  return null;
}

// Width and height from the header, checked before decoding to bound memory.
export function imageSize(bytes: Uint8Array, type: SourceType): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (type === "image/png") {
      const png = parsePng(bytes);
      return png ? { width: png.width, height: png.height } : null;
    }
    if (type === "image/webp") {
      const chunk = String.fromCharCode(...bytes.subarray(12, 16));
      if (chunk === "VP8X") {
        return {
          width: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16),
          height: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16),
        };
      }
      if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
      if (chunk === "VP8L") {
        const bits = view.getUint32(21, true);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
      return null;
    }
    return jpegSize(bytes, view);
  } catch {
    return null;
  }
  return null;
}

function flatten(image: ImageData) {
  // Photos are published on a light page: transparent pixels become white.
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3];
    if (alpha === 255) continue;
    for (let channel = 0; channel < 3; channel++) {
      data[index + channel] = Math.round((data[index + channel] * alpha + 255 * (255 - alpha)) / 255);
    }
    data[index + 3] = 255;
  }
  return image;
}

// EXIF orientation (tag 0x0112) from a TIFF block, 1 when absent or invalid.
export function tiffOrientation(tiff: Uint8Array) {
  if (tiff.length >= 6 && String.fromCharCode(...tiff.subarray(0, 6)) === "Exif\0\0") tiff = tiff.subarray(6);
  if (tiff.length < 8) return 1;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return 1;
  try {
    const ifd = view.getUint32(4, little);
    const count = view.getUint16(ifd, little);
    for (let index = 0; index < count && index < 200; index++) {
      const entry = ifd + 2 + index * 12;
      if (view.getUint16(entry, little) === 0x0112) {
        const value = view.getUint16(entry + 8, little);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch {
    return 1;
  }
  return 1;
}

// The EXIF block of a PNG (eXIf chunk) or WebP (EXIF chunk); JPEG is handled by its decoder.
export function containerOrientation(bytes: Uint8Array, type: SourceType) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const name = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  try {
    if (type === "image/png") {
      for (let at = 8; at + 12 <= bytes.length;) {
        const length = view.getUint32(at);
        if (at + 12 + length > bytes.length) return 1;
        if (name(at + 4) === "eXIf") return tiffOrientation(bytes.subarray(at + 8, at + 8 + length));
        if (name(at + 4) === "IEND") return 1;
        at += 12 + length;
      }
    }
    if (type === "image/webp") {
      for (let at = 12; at + 8 <= bytes.length;) {
        const length = view.getUint32(at + 4, true);
        if (name(at) === "EXIF") return tiffOrientation(bytes.subarray(at + 8, at + 8 + length));
        at += 8 + length + (length & 1);
      }
    }
  } catch {
    return 1;
  }
  return 1;
}

// Applies orientations 2-8 (mirror and rotation) to an RGBA image.
export function orient(image: ImageData, orientation: number): ImageData {
  if (orientation <= 1 || orientation > 8) return image;
  const { width, height, data } = image;
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const aligned = data.byteOffset % 4 === 0 ? data : new Uint8ClampedArray(data);
  const source = new Uint32Array(aligned.buffer, aligned.byteOffset, width * height);
  const out = new Uint8ClampedArray(width * height * 4);
  const target = new Uint32Array(out.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let nx = x, ny = y;
      switch (orientation) {
        case 2: nx = width - 1 - x; break;
        case 3: nx = width - 1 - x; ny = height - 1 - y; break;
        case 4: ny = height - 1 - y; break;
        case 5: nx = y; ny = x; break;
        case 6: nx = height - 1 - y; ny = x; break;
        case 7: nx = height - 1 - y; ny = width - 1 - x; break;
        case 8: nx = y; ny = width - 1 - x; break;
      }
      target[ny * outWidth + nx] = source[y * width + x];
    }
  }
  return { data: out, width: outWidth, height: outHeight, colorSpace: "srgb" } as unknown as ImageData;
}

// Area-average resampling (each output pixel is the exact coverage-weighted mean
// of the source pixels under it): good antialiasing for photo downscaling, done
// row by row in JS so only two float rows are held. Never upscales.
export function areaResize(image: ImageData, width: number, height: number): ImageData {
  if (width >= image.width && height >= image.height) return image;
  const source = image.data;
  const scaleX = image.width / width;
  const scaleY = image.height / height;
  // Horizontal weights per output column.
  const starts = new Int32Array(width);
  const counts = new Int32Array(width);
  const weights: number[] = [];
  for (let x = 0; x < width; x++) {
    const x0 = x * scaleX, x1 = x0 + scaleX;
    starts[x] = Math.floor(x0);
    const end = Math.min(image.width, Math.ceil(x1));
    counts[x] = end - starts[x];
    for (let sx = starts[x]; sx < end; sx++) weights.push(Math.min(x1, sx + 1) - Math.max(x0, sx));
  }
  const weightTable = Float32Array.from(weights);
  const row = new Float32Array(width * 3);
  const sums = new Float32Array(width * 3);
  const out = new Uint8ClampedArray(width * height * 4);
  const area = scaleX * scaleY;
  for (let y = 0; y < height; y++) {
    const y0 = y * scaleY, y1 = y0 + scaleY;
    sums.fill(0);
    for (let sy = Math.floor(y0); sy < Math.min(image.height, Math.ceil(y1)); sy++) {
      const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
      const line = sy * image.width * 4;
      for (let x = 0, w = 0; x < width; x++) {
        let r = 0, g = 0, b = 0;
        for (let n = 0, at = line + starts[x] * 4; n < counts[x]; n++, at += 4, w++) {
          const weight = weightTable[w];
          r += source[at] * weight;
          g += source[at + 1] * weight;
          b += source[at + 2] * weight;
        }
        row[x * 3] = r;
        row[x * 3 + 1] = g;
        row[x * 3 + 2] = b;
      }
      for (let i = 0; i < row.length; i++) sums[i] += row[i] * wy;
    }
    const base = y * width * 4;
    for (let x = 0; x < width; x++) {
      out[base + x * 4] = Math.round(sums[x * 3] / area);
      out[base + x * 4 + 1] = Math.round(sums[x * 3 + 1] / area);
      out[base + x * 4 + 2] = Math.round(sums[x * 3 + 2] / area);
      out[base + x * 4 + 3] = 255;
    }
  }
  return { data: out, width, height, colorSpace: "srgb" } as unknown as ImageData;
}

// Integer box reduction: averages k x k blocks. Cheap, and it bounds what the
// area resampling has to hold (used for streamed PNG and the generic PNG decoder).
export function boxReduce(image: ImageData, k: number): ImageData {
  if (k <= 1) return image;
  const width = Math.max(1, Math.floor(image.width / k));
  const height = Math.max(1, Math.floor(image.height / k));
  const out = new Uint8ClampedArray(width * height * 4);
  const source = image.data;
  const area = k * k;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < k; dy++) {
        let at = ((y * k + dy) * image.width + x * k) * 4;
        for (let dx = 0; dx < k; dx++, at += 4) {
          r += source[at];
          g += source[at + 1];
          b += source[at + 2];
        }
      }
      const to = (y * width + x) * 4;
      out[to] = Math.round(r / area);
      out[to + 1] = Math.round(g / area);
      out[to + 2] = Math.round(b / area);
      out[to + 3] = 255;
    }
  }
  return { data: out, width, height, colorSpace: "srgb" } as unknown as ImageData;
}

const factorFor = (width: number, height: number) => Math.max(1, Math.floor(Math.max(width, height) / longSide));

// The decoded size must match the header the limits were checked on (EXIF
// rotation may swap the sides). A mismatch means the parser and the decoder
// disagree: the photo is refused.
export function assertDecodedSize(image: { width: number; height: number }, size: { width: number; height: number }) {
  const same = image.width === size.width && image.height === size.height;
  const turned = image.width === size.height && image.height === size.width;
  if (!same && !turned) {
    throw new ToolError("La fotografia non è leggibile: il file è danneggiato o in un formato non gestito.");
  }
}

async function decode(
  bytes: Uint8Array,
  type: SourceType,
  size: { width: number; height: number },
  png: ParsedPng | null,
): Promise<ImageData> {
  const k = factorFor(size.width, size.height);
  try {
    if (type === "image/png") {
      const streamed = await decodePngReduced(png!, k);
      if (streamed) return streamed;
      if (size.width * size.height > maxGenericPng) {
        throw new ToolError("PNG interlacciato o in un formato raro oltre 4 megapixel: esportalo come JPEG o PNG standard.");
      }
      return boxReduce(flatten(await decodePng(bytes.slice().buffer) as ImageData), k);
    }
    // A fresh decoder instance per photo: its WebAssembly memory (which only
    // grows) is released with the instance instead of staying at the peak.
    if (type === "image/jpeg") {
      await initJpeg(compiled!.jpeg);
      // preserveOrientation=true makes the decoder honour the EXIF orientation,
      // so phone photos come out upright (verified with orientation 6).
      const full = await decodeJpeg(bytes.slice().buffer, { preserveOrientation: true }) as ImageData;
      await initJpeg(compiled!.jpeg);
      assertDecodedSize(full, size);
      return flatten(full);
    }
    await initWebpDecode(compiled!.webp);
    const full = await decodeWebp(bytes.slice().buffer) as ImageData;
    await initWebpDecode(compiled!.webp);
    return flatten(full);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError("La fotografia non è leggibile: il file è danneggiato o in un formato non gestito.");
  }
}

// Long side and quality, from best to smallest. The first that fits wins.
const ladder: Array<[number, number]> = [[1600, 82], [1600, 74], [1400, 70], [1200, 66], [1024, 62]];

export type WebpResult = {
  bytes: Uint8Array;
  image: ImageData;
  width: number;
  height: number;
  quality: number;
  source: { type: SourceType; width: number; height: number };
};

export async function toWebp(bytes: Uint8Array): Promise<WebpResult> {
  const type = sniffImage(bytes);
  if (!type) throw new ToolError("Formato non ammesso: usa una fotografia JPEG, PNG o WebP.");
  if (bytes.length > maxSourceBytes) throw new ToolError("La fotografia supera 20 MB.");
  // PNG: one strictly validated header drives the size check, the reduction and the allocations.
  const png = type === "image/png" ? parsePng(bytes) : null;
  if (type === "image/png" && !png) throw new ToolError("PNG non valido o danneggiato.");
  const size = png ? { width: png.width, height: png.height } : imageSize(bytes, type);
  if (!size || !size.width || !size.height || size.width * size.height > maxPixels) {
    throw new ToolError("Dimensioni della fotografia non valide o superiori a 12,6 megapixel.");
  }
  if (Math.min(size.width, size.height) < minSide) {
    throw new ToolError(`La fotografia è troppo piccola: il lato corto deve essere di almeno ${minSide} pixel.`);
  }
  await codecs();
  const orientation = type === "image/jpeg" ? 1 : containerOrientation(bytes, type);
  const image = orient(flatten(await decode(bytes, type, size, png)), orientation);
  const source = { type, width: size.width, height: size.height };
  let scaled = image;
  let scaledSide = Math.max(image.width, image.height);
  for (const [side, quality] of ladder) {
    if (Math.max(image.width, image.height) > side && scaledSide !== side) {
      const ratio = side / Math.max(image.width, image.height);
      scaled = areaResize(image, Math.max(1, Math.round(image.width * ratio)), Math.max(1, Math.round(image.height * ratio)));
      scaledSide = side;
    }
    // Only pixels are encoded: EXIF, GPS, XMP and ICC metadata are dropped.
    const output = new Uint8Array(await encodeWebp(scaled, { quality, method: 4 }));
    if (output.length <= maxWebp && sniffImage(output) === "image/webp") {
      return { bytes: output, image: scaled, width: scaled.width, height: scaled.height, quality, source };
    }
  }
  throw new ToolError("La fotografia supera 1 MiB anche dopo la compressione.");
}

// Small preview from pixels already in memory, or from a stored WebP.
export async function previewWebp(input: ImageData | Uint8Array, side = 480) {
  await codecs();
  let image: ImageData;
  if (input instanceof Uint8Array) {
    const size = sniffImage(input) === "image/webp" ? imageSize(input, "image/webp") : null;
    // Only WebP produced by this pipeline (long side <= 1600) is decoded here.
    if (!size || Math.max(size.width, size.height) > longSide) throw new ToolError("Anteprima non disponibile.");
    await initWebpDecode(compiled!.webp);
    image = await decodeWebp(input.slice().buffer) as ImageData;
    await initWebpDecode(compiled!.webp);
  } else {
    image = input;
  }
  const ratio = Math.min(1, side / Math.max(image.width, image.height));
  const small = areaResize(image, Math.max(1, Math.round(image.width * ratio)), Math.max(1, Math.round(image.height * ratio)));
  return new Uint8Array(await encodeWebp(small, { quality: 60, method: 2 }));
}
