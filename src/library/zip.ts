/** Small ZIP reader and writer for project files: entries are stored (audio barely compresses), read back stored or deflated. */

export interface ZipEntry { name: string; data: Uint8Array }

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** 1 January 1980, the first date ZIP can hold: the same project gives the same file. */
const DOS_DATE = 0x21;
const UTF8_NAMES = 0x800;

/** The archive as parts for a Blob, so large recordings are not copied. */
export function zipParts(entries: readonly ZipEntry[]): Uint8Array[] {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const label = new TextEncoder().encode(name);
    const crc = crc32(data);
    const common = (view: DataView, at: number) => {
      view.setUint16(at, 20, true); view.setUint16(at + 2, UTF8_NAMES, true); view.setUint16(at + 4, 0, true);
      view.setUint16(at + 6, 0, true); view.setUint16(at + 8, DOS_DATE, true); view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, data.length, true); view.setUint32(at + 18, data.length, true); view.setUint16(at + 22, label.length, true);
    };
    const local = new Uint8Array(30 + label.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, LOCAL, true);
    common(localView, 4);
    local.set(label, 30);
    const directory = new Uint8Array(46 + label.length);
    const directoryView = new DataView(directory.buffer);
    directoryView.setUint32(0, CENTRAL, true);
    directoryView.setUint16(4, 20, true);
    common(directoryView, 6);
    directoryView.setUint32(42, offset, true);
    directory.set(label, 46);
    parts.push(local, data);
    central.push(directory);
    offset += local.length + data.length;
  }
  const size = central.reduce((sum, item) => sum + item.length, 0);
  if (offset + size > 0xffffffff || entries.length > 0xffff) throw new RangeError('Project file too large.');
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, END, true);
  endView.setUint16(8, entries.length, true); endView.setUint16(10, entries.length, true);
  endView.setUint32(12, size, true); endView.setUint32(16, offset, true);
  return [...parts, ...central, end];
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Every file in the archive; throws when it is not a readable ZIP or an entry is damaged. */
export async function readZip(archive: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = archive.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('Not a project file.');
  const files = new Map<string, Uint8Array>();
  let at = view.getUint32(end + 16, true);
  for (let index = view.getUint16(end + 10, true); index > 0; index--) {
    if (view.getUint32(at, true) !== CENTRAL) throw new Error('Damaged project file.');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (method !== 0 && method !== 8) throw new Error('Damaged project file.');
    const raw = archive.subarray(start, start + packed);
    const data = method === 8 ? await inflate(raw) : raw;
    if (raw.length !== packed || crc32(data) !== crc) throw new Error('Damaged project file.');
    files.set(name, data);
  }
  return files;
}
