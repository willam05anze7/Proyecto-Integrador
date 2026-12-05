const encoder = new TextEncoder();
const crcPolynomial = 0xedb88320;
const crcMask = 0xffffffff;
const BYTE_BITS = 8;
const localSignature = 0x04034b50;
const centralSignature = 0x02014b50;
const endSignature = 0x06054b50;
const version = 20;
const utf8Flag = 0x0800;

function crc32(bytes: Uint8Array) {
  let crc = crcMask;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < BYTE_BITS; bit++) crc = (crc >>> 1) ^ (crc & 1 ? crcPolynomial : 0);
  }
  return (crc ^ crcMask) >>> 0;
}

function writeRecord(words: readonly (readonly [number, 2 | 4])[]) {
  const buffer = new ArrayBuffer(words.reduce((size, [, length]) => size + length, 0));
  const view = new DataView(buffer);
  let offset = 0;
  for (const [value, length] of words) {
    if (length === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    offset += length;
  }
  return buffer;
}

export function makeZip(files: Record<string, string>) {
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  let localOffset = 0;
  let centralLength = 0;

  for (const [filename, source] of Object.entries(files)) {
    const name = encoder.encode(filename);
    const bytes = encoder.encode(source);
    const sizes = [[crc32(bytes), 4], [bytes.length, 4], [bytes.length, 4], [name.length, 2], [0, 2]] as const;
    const metadata = [[version, 2], [utf8Flag, 2], [0, 2], [0, 2], [33, 2], ...sizes] as const;
    const header = writeRecord([[localSignature, 4], ...metadata]);
    const directory = writeRecord([[centralSignature, 4], [version, 2], ...metadata,
      [0, 2], [0, 2], [0, 2], [0, 4], [localOffset, 4]]);
    local.push(header, name, bytes);
    central.push(directory, name);
    localOffset += header.byteLength + name.byteLength + bytes.byteLength;
    centralLength += directory.byteLength + name.byteLength;
  }

  const count = Object.keys(files).length;
  const footer = writeRecord([[endSignature, 4], [0, 2], [0, 2], [count, 2], [count, 2],
    [centralLength, 4], [localOffset, 4], [0, 2]]);
  return new Blob([...local, ...central, footer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
