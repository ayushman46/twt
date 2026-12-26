/**
 * A tiny store-only (uncompressed) ZIP writer: enough for an Obsidian vault
 * of Markdown notes without pulling in a compression library. UTF-8 names
 * (Hindi titles work), CRC-32 checked, readable by every unzip tool, Windows
 * Explorer and macOS Archive Utility.
 */

export interface ZipEntry {
  /** Path inside the archive, "/"-separated. */
  name: string;
  data: string | Uint8Array;
  /** Modification time (ms epoch); defaults to now. */
  mtime?: number;
}

let table: Uint32Array | null = null;

export function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** MS-DOS date/time fields (local time, 2-second resolution, 1980–2107). */
function dosTime(ms: number): { time: number; date: number } {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export function zipStore(entries: readonly ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const path = e.name.replace(/\\/g, '/').replace(/^\/+/, '');
    // Unpacked, such a path could land outside the folder the user chose.
    if (path.split('/').some((part) => part === '.' || part === '..')) throw new RangeError('zip path with a dot segment');
    const name = enc.encode(path);
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const crc = crc32(data);
    const { time, date } = dosTime(e.mtime ?? Date.now());

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // local file header
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); // central directory header
    cv.setUint16(4, 20, true); // made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true); // local header offset
    central.set(name, 46);

    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  // Sizes and offsets are 32-bit here: better no file than one that looks fine and isn't.
  if (offset + cdSize >= 0xffffffff) throw new RangeError('zip archive over 4 GiB');

  // The plain end record counts files in 16 bits, and 0xffff in it means "see the ZIP64 record".
  const zip64 = entries.length >= 0xffff;
  const end = new Uint8Array(zip64 ? 56 + 20 + 22 : 22);
  if (zip64) {
    const z = new DataView(end.buffer, 0, 76);
    z.setUint32(0, 0x06064b50, true); // ZIP64 end of central directory
    z.setBigUint64(4, 44n, true); // size of the rest of this record
    z.setUint16(12, 45, true); // made by
    z.setUint16(14, 45, true); // version needed
    z.setBigUint64(24, BigInt(entries.length), true);
    z.setBigUint64(32, BigInt(entries.length), true);
    z.setBigUint64(40, BigInt(cdSize), true);
    z.setBigUint64(48, BigInt(offset), true);
    z.setUint32(56, 0x07064b50, true); // ZIP64 locator
    z.setBigUint64(64, BigInt(offset + cdSize), true);
    z.setUint32(72, 1, true); // number of disks
  }
  const count = Math.min(entries.length, 0xffff);
  const ev = new DataView(end.buffer, end.length - 22);
  ev.setUint32(0, 0x06054b50, true); // end of central directory
  ev.setUint16(8, count, true);
  ev.setUint16(10, count, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + end.length);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
