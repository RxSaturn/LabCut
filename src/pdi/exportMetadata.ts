export const LABCUT_SIGNATURE = 'labcut';
export const LABCUT_SOFTWARE_NAME = 'LabCut';

// Standard IEEE 802.3 CRC-32 lookup table for PNG chunk integrity
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32BE(buf: Uint8Array, offset: number, value: number) {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function writeUint32LE(buf: Uint8Array, offset: number, value: number) {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function buildPngTextChunk(keyword: string, text: string): Uint8Array {
  const keyBytes = asciiBytes(keyword);
  const valBytes = new TextEncoder().encode(text);
  const dataLen = keyBytes.length + 1 + valBytes.length;

  const chunk = new Uint8Array(12 + dataLen);
  writeUint32BE(chunk, 0, dataLen);
  chunk.set(asciiBytes('tEXt'), 4);
  chunk.set(keyBytes, 8);
  chunk[8 + keyBytes.length] = 0; // null separator per PNG spec
  chunk.set(valBytes, 8 + keyBytes.length + 1);

  const checksum = crc32(chunk.subarray(4, 8 + dataLen));
  writeUint32BE(chunk, 8 + dataLen, checksum);
  return chunk;
}

/**
 * Injects spec-compliant PNG `tEXt` metadata chunks immediately before `IEND`.
 */
export function injectPngMetadata(
  pngBytes: Uint8Array,
  fields: Record<string, string>
): Uint8Array<ArrayBuffer> {
  // Verify 8-byte PNG signature
  if (
    pngBytes.length < 20 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    const copy = new Uint8Array(new ArrayBuffer(pngBytes.length));
    copy.set(pngBytes);
    return copy;
  }

  let offset = 8;
  let iendOffset = -1;
  while (offset + 12 <= pngBytes.length) {
    const len = readUint32BE(pngBytes, offset);
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );
    if (type === 'IEND') {
      iendOffset = offset;
      break;
    }
    offset += 12 + len;
  }

  if (iendOffset === -1) {
    const copy = new Uint8Array(new ArrayBuffer(pngBytes.length));
    copy.set(pngBytes);
    return copy;
  }

  const textChunks = Object.entries(fields).map(([k, v]) => buildPngTextChunk(k, v));
  const extraLen = textChunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(new ArrayBuffer(pngBytes.length + extraLen));

  out.set(pngBytes.subarray(0, iendOffset), 0);
  let cursor = iendOffset;
  for (const chunk of textChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  out.set(pngBytes.subarray(iendOffset), cursor);
  return out;
}

/**
 * Injects a standard JPEG COM (0xFF 0xFE) comment segment directly after SOI (0xFF 0xD8).
 */
export function injectJpegComment(
  jpegBytes: Uint8Array,
  comment: string
): Uint8Array<ArrayBuffer> {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    const copy = new Uint8Array(new ArrayBuffer(jpegBytes.length));
    copy.set(jpegBytes);
    return copy;
  }

  const payload = new TextEncoder().encode(comment);
  const segLen = payload.length + 2; // length includes the 2 length bytes
  const segment = new Uint8Array(2 + segLen);
  segment[0] = 0xff;
  segment[1] = 0xfe;
  segment[2] = (segLen >>> 8) & 0xff;
  segment[3] = segLen & 0xff;
  segment.set(payload, 4);

  const out = new Uint8Array(new ArrayBuffer(jpegBytes.length + segment.length));
  out.set(jpegBytes.subarray(0, 2), 0);
  out.set(segment, 2);
  out.set(jpegBytes.subarray(2), 2 + segment.length);
  return out;
}

/**
 * Injects an XMP metadata chunk into a WebP RIFF container, upgrading simple VP8/VP8L
 * bitstreams to an extended VP8X container when necessary so viewers remain 100% compliant.
 */
export function injectWebpXmpMetadata(
  webpBytes: Uint8Array,
  xmpXml: string,
  width: number,
  height: number,
  hasAlpha: boolean
): Uint8Array<ArrayBuffer> {
  if (
    webpBytes.length < 20 ||
    String.fromCharCode(webpBytes[0], webpBytes[1], webpBytes[2], webpBytes[3]) !== 'RIFF' ||
    String.fromCharCode(webpBytes[8], webpBytes[9], webpBytes[10], webpBytes[11]) !== 'WEBP'
  ) {
    const copy = new Uint8Array(new ArrayBuffer(webpBytes.length));
    copy.set(webpBytes);
    return copy;
  }

  const xmpPayload = new TextEncoder().encode(xmpXml);
  const xmpPad = xmpPayload.length % 2;
  const xmpChunk = new Uint8Array(8 + xmpPayload.length + xmpPad);
  xmpChunk.set(asciiBytes('XMP '), 0);
  writeUint32LE(xmpChunk, 4, xmpPayload.length);
  xmpChunk.set(xmpPayload, 8);

  const firstFourCC = String.fromCharCode(
    webpBytes[12],
    webpBytes[13],
    webpBytes[14],
    webpBytes[15]
  );

  // If already VP8X, set the XMP flag bit (0x04) and append the XMP chunk
  if (firstFourCC === 'VP8X' && webpBytes.length >= 30) {
    const bodyLen = webpBytes.length - 12;
    const totalRiffPayload = 4 + bodyLen + xmpChunk.length;
    const out = new Uint8Array(new ArrayBuffer(8 + totalRiffPayload));
    out.set(webpBytes, 0);
    writeUint32LE(out, 4, totalRiffPayload);
    out[20] = out[20] | 0x04; // XMP flag
    out.set(xmpChunk, webpBytes.length);
    return out;
  }

  // Simple VP8 / VP8L -> prepend valid 18-byte VP8X chunk (8 header + 10 payload)
  const vp8xChunk = new Uint8Array(18);
  vp8xChunk.set(asciiBytes('VP8X'), 0);
  writeUint32LE(vp8xChunk, 4, 10);
  // Flags: bit 2 = XMP (0x04), bit 4 = Alpha (0x10)
  vp8xChunk[8] = 0x04 | (hasAlpha ? 0x10 : 0x00);
  const wMinus1 = Math.max(0, Math.min(0xffffff, Math.round(width) - 1));
  const hMinus1 = Math.max(0, Math.min(0xffffff, Math.round(height) - 1));
  // 24-bit little-endian canvas width-1 and height-1
  vp8xChunk[12] = wMinus1 & 0xff;
  vp8xChunk[13] = (wMinus1 >>> 8) & 0xff;
  vp8xChunk[14] = (wMinus1 >>> 16) & 0xff;
  vp8xChunk[15] = hMinus1 & 0xff;
  vp8xChunk[16] = (hMinus1 >>> 8) & 0xff;
  vp8xChunk[17] = (hMinus1 >>> 16) & 0xff;

  const origBody = webpBytes.subarray(12);
  const origBodyPad = origBody.length % 2;
  const totalRiffPayload = 4 + vp8xChunk.length + origBody.length + origBodyPad + xmpChunk.length;
  const out = new Uint8Array(new ArrayBuffer(8 + totalRiffPayload));

  out.set(asciiBytes('RIFF'), 0);
  writeUint32LE(out, 4, totalRiffPayload);
  out.set(asciiBytes('WEBP'), 8);
  out.set(vp8xChunk, 12);
  out.set(origBody, 12 + vp8xChunk.length);
  out.set(xmpChunk, 12 + vp8xChunk.length + origBody.length + origBodyPad);
  return out;
}

export function buildLabCutXmpXml(opTag: string): string {
  return (
    `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">` +
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<xmp:CreatorTool>${LABCUT_SOFTWARE_NAME}</xmp:CreatorTool>` +
    `<dc:description>signature=${LABCUT_SIGNATURE};op=${opTag}</dc:description>` +
    `</rdf:Description>` +
    `</rdf:RDF>` +
    `</x:xmpmeta>` +
    `<?xpacket end="w"?>`
  );
}

/**
 * Embeds the hard-coded LabCut platform signature and operation metadata into PNG, JPEG, or WebP blobs.
 */
export async function embedLabCutMetadataBlob(
  blob: Blob,
  format: 'png' | 'jpeg' | 'webp',
  opTag: string,
  dims: { width: number; height: number; hasAlpha: boolean }
): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());

  if (format === 'png') {
    const tagged = injectPngMetadata(bytes, {
      Software: LABCUT_SOFTWARE_NAME,
      Signature: LABCUT_SIGNATURE,
      Operation: opTag,
      Comment: `${LABCUT_SOFTWARE_NAME} | signature=${LABCUT_SIGNATURE} | op=${opTag}`,
    });
    return new Blob([tagged], { type: 'image/png' });
  }

  if (format === 'jpeg') {
    const tagged = injectJpegComment(
      bytes,
      `${LABCUT_SOFTWARE_NAME} | signature=${LABCUT_SIGNATURE} | op=${opTag}`
    );
    return new Blob([tagged], { type: 'image/jpeg' });
  }

  const tagged = injectWebpXmpMetadata(
    bytes,
    buildLabCutXmpXml(opTag),
    dims.width,
    dims.height,
    dims.hasAlpha
  );
  return new Blob([tagged], { type: 'image/webp' });
}
