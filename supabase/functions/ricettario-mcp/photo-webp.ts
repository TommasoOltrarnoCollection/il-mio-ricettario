// Server-side conversion of an approved photo to a WebP of at most 1 MiB.
// The codecs are the npm @jsquash builds. Their WebAssembly files are fetched
// once per isolate from two public mirrors of the same npm version and are
// accepted only if their SHA-256 matches the value pinned here (computed from
// the npm tarballs, whose integrity npm verifies).
import encodeWebp, { init as initWebpEncode } from "@jsquash/webp/encode.js";
import decodeWebp, { init as initWebpDecode } from "@jsquash/webp/decode.js";
import decodePng, { init as initPng } from "@jsquash/png/decode.js";
import decodeJpeg, { init as initJpeg } from "@jsquash/jpeg/decode.js";
import resize, { initResize } from "@jsquash/resize";
import { simd } from "wasm-feature-detect";
import { ToolError } from "../_shared/mcp.ts";

export const maxWebp = 1024 * 1024;
export const maxSourceBytes = 20 * 1024 * 1024;
// 16 MP (4096 x 4096): a decoded RGBA frame is 64 MiB, so decoding, one resized
// copy and the encoder stay well inside the 256 MB Edge worker. 12 MP phone photos pass.
export const maxPixels = 4096 * 4096;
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
  resize: {
    path: "resize@2.1.1/lib/resize/pkg/squoosh_resize_bg.wasm",
    sha256: "5b1f702d502c4d0a70b99f78691bd554d566ba95859e4c57af5435955a1d74a5",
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

let ready: Promise<void> | undefined;
export function codecs() {
  ready ??= (async () => {
    const scope = globalThis as unknown as Record<string, unknown>;
    scope.ImageData ??= class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    };
    const useSimd = await simd();
    const [encoder, webp, png, jpeg, resizer] = await Promise.all([
      compile(useSimd ? wasm.webpEncodeSimd : wasm.webpEncode),
      compile(wasm.webpDecode),
      compile(wasm.png),
      compile(wasm.jpeg),
      compile(wasm.resize),
    ]);
    await Promise.all([
      initWebpEncode(encoder),
      initWebpDecode(webp),
      initPng(png),
      initJpeg(jpeg),
      initResize(resizer),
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

// Width and height from the header, checked before decoding to bound memory.
export function imageSize(bytes: Uint8Array, type: SourceType): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (type === "image/png") return { width: view.getUint32(16), height: view.getUint32(20) };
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
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        offset += 2;
        continue;
      }
      const length = view.getUint16(offset + 2);
      if (length < 2) return null;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
      }
      offset += 2 + length;
    }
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
        if (name(at + 4) === "eXIf") return tiffOrientation(bytes.subarray(at + 8, at + 8 + length));
        if (name(at + 4) === "IDAT" || name(at + 4) === "IEND") return 1;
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

async function decode(bytes: Uint8Array, type: SourceType): Promise<ImageData> {
  // No extra copy when the view covers its whole buffer (the usual case).
  const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer as ArrayBuffer
    : bytes.slice().buffer;
  try {
    // preserveOrientation=true makes the decoder honour the EXIF orientation,
    // so phone photos come out upright (verified with orientation 6).
    const image = type === "image/png"
      ? await decodePng(buffer)
      : type === "image/jpeg"
      ? await decodeJpeg(buffer, { preserveOrientation: true })
      : await decodeWebp(buffer);
    return image as ImageData;
  } catch {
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
  const size = imageSize(bytes, type);
  if (!size || !size.width || !size.height || size.width * size.height > maxPixels) {
    throw new ToolError("Dimensioni della fotografia non valide o superiori a 16 megapixel.");
  }
  if (Math.min(size.width, size.height) < minSide) {
    throw new ToolError(`La fotografia è troppo piccola: il lato corto deve essere di almeno ${minSide} pixel.`);
  }
  await codecs();
  const orientation = type === "image/jpeg" ? 1 : containerOrientation(bytes, type);
  const image = orient(flatten(await decode(bytes, type)), orientation);
  const source = { type, width: image.width, height: image.height };
  let scaled = image;
  let scaledSide = Math.max(image.width, image.height);
  for (const [side, quality] of ladder) {
    if (Math.max(image.width, image.height) > side && scaledSide !== side) {
      const ratio = side / Math.max(image.width, image.height);
      scaled = await resize(image, {
        width: Math.max(1, Math.round(image.width * ratio)),
        height: Math.max(1, Math.round(image.height * ratio)),
        method: "lanczos3",
        premultiply: false,
        linearRGB: false,
      }) as ImageData;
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
  const image = input instanceof Uint8Array ? await decodeWebp(input.slice().buffer) as ImageData : input;
  const ratio = Math.min(1, side / Math.max(image.width, image.height));
  const small = ratio < 1
    ? await resize(image, {
      width: Math.max(1, Math.round(image.width * ratio)),
      height: Math.max(1, Math.round(image.height * ratio)),
      method: "triangle",
    }) as ImageData
    : image;
  return new Uint8Array(await encodeWebp(small, { quality: 60, method: 2 }));
}
