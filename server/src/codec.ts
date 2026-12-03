/** base64 <-> Uint8Array helpers. Self-contained: the server never imports @lantern-kit/core. */

export function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

export function fromBase64(s: string): Uint8Array {
  const buf = Buffer.from(s, 'base64');
  // Copy into a standalone Uint8Array so callers never alias Node's Buffer pool.
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}
