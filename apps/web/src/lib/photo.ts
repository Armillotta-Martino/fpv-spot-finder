// Shrink photos in the browser before upload (about 1600 px and 300 kB), so the free storage and
// bandwidth go a long way. Also drops the photo's location data, which the canvas never copies.
export async function shrinkPhoto(file: Blob, max = 1600, target = 300_000): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * k);
  cv.height = Math.round(bmp.height * k);
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close?.();
  let q = 0.82,
    out: Blob | null = null;
  for (let i = 0; i < 6; i++) {
    out = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/jpeg', q));
    if (out && out.size <= target) break;
    q -= 0.12;
  }
  if (!out) throw new Error('could not read the photo');
  return out;
}
