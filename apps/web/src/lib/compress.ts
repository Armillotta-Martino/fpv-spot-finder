// Cache rows are gzipped JSON in base64, so they stay small in the database and over the network.
// Browsers without CompressionStream (very old ones) store plain JSON instead.
const hasGzip = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

function toB64(buf: Uint8Array) {
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function pack(obj: unknown): Promise<string> {
  const json = JSON.stringify(obj);
  if (!hasGzip) return 'js:' + json;
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  return 'gz:' + toB64(new Uint8Array(await new Response(stream).arrayBuffer()));
}

export async function unpack(s: string): Promise<unknown> {
  if (s.startsWith('js:')) return JSON.parse(s.slice(3));
  if (!s.startsWith('gz:') || !hasGzip) throw new Error('unknown format');
  const stream = new Blob([fromB64(s.slice(3))]).stream().pipeThrough(new DecompressionStream('gzip'));
  // a bad row could unpack to hundreds of MB and crash the tab: stop at 20 MB
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 20e6) {
      void reader.cancel();
      throw new Error('too big');
    }
    parts.push(value);
  }
  return JSON.parse(await new Blob(parts as BlobPart[]).text());
}
