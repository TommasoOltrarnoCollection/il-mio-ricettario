import encode, { init } from '@jsquash/webp/encode.js';
import baseline from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import simd from '@jsquash/webp/codec/enc/webp_enc_simd.wasm?url';

let encoder: ReturnType<typeof init> | undefined;
const maxInput = 25 * 1024 * 1024;
const maxOutput = 1024 * 1024;

export async function optimizedPhoto(file: File): Promise<Blob> {
  const validType = /^image\/(?:jpeg|png|webp|avif|heic|heif)$/i.test(file.type);
  const knownExtension = /\.(?:jpe?g|png|webp|avif|heic|heif)$/i.test(file.name);
  if (!file.size || file.size > maxInput ||
      !(validType || ((!file.type || file.type === 'application/octet-stream') && knownExtension))) {
    throw new Error('Scegli una foto JPEG, HEIC, PNG, WebP o AVIF fino a 25 MB.');
  }

  const address = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const image = new Image();
    image.src = address;
    try {
      await image.decode();
    } catch {
      throw new Error('Il browser non riesce ad aprire questa foto. Apri il link in Safari o scegli una copia JPEG.');
    }
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height || width * height > 64_000_000) {
      throw new Error('Dimensioni della foto non supportate.');
    }

    encoder ??= init({locateFile: (filename: string) => filename.includes('_simd') ? simd : baseline}).catch(error => {
      encoder = undefined;
      throw error;
    });
    await encoder;

    for (const [dimension, quality] of [[1920, 83], [1600, 76], [1280, 68], [960, 60]]) {
      const ratio = Math.min(1, dimension / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const context = canvas.getContext('2d', {alpha: false, willReadFrequently: true});
      if (!context) throw new Error('La foto non può essere elaborata in questo browser.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      // The encoder receives only the upright canvas pixels, with no EXIF, GPS or other metadata.
      const bytes = await encode(context.getImageData(0, 0, canvas.width, canvas.height), {quality, lossless: 0});
      if (bytes.byteLength <= maxOutput) return new Blob([bytes], {type:'image/webp'});
    }
    throw new Error('La foto è troppo grande anche dopo la compressione. Scegline un’altra.');
  } finally {
    URL.revokeObjectURL(address);
    canvas.width = canvas.height = 1;
  }
}
