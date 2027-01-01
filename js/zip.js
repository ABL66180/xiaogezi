// 极简 ZIP 读写（写：store 不压缩、流式算校验；读：按需切片，不整包读进内存），用于备份与分享包
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

let CRC_TABLE = null;
function crcTable() {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
  }
  return CRC_TABLE;
}
function crcUpdate(crc, u8) {
  const t = crcTable();
  for (let i = 0; i < u8.length; i++) crc = t[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
  return crc;
}
function crc32(u8) {
  return (crcUpdate(0xFFFFFFFF, u8) ^ 0xFFFFFFFF) >>> 0;
}
/* 大 Blob 分块读、增量算 CRC，读完即丢，不把整张照片留在内存里 */
async function crc32Blob(blob) {
  let crc = 0xFFFFFFFF;
  if (typeof blob.stream === 'function') {
    const reader = blob.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.length) crc = crcUpdate(crc, value);
    }
  } else {
    crc = crcUpdate(crc, new Uint8Array(await blob.arrayBuffer()));
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function toBytes(data) {
  if (data instanceof Uint8Array) return Promise.resolve(data);
  if (typeof data === 'string') return Promise.resolve(enc.encode(data));
  if (data instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(data));
  return Promise.reject(new Error('不支持的数据类型'));
}

/* entries: [{ name, data: string | Uint8Array | ArrayBuffer | Blob }] → Blob(application/zip)
   Blob 直接作为结果 Blob 的分片拼接（浏览器自己管理落盘），只逐块读取计算 CRC，峰值内存与照片总量无关 */
export async function makeZip(entries) {
  const now = new Date();
  const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
  const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    let data;
    let size;
    let crc;
    if (e.data instanceof Blob) {
      data = e.data;
      size = e.data.size;
      crc = await crc32Blob(e.data);
    } else {
      data = await toBytes(e.data);
      size = data.length;
      crc = crc32(data);
    }
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    parts.push(local, data);
    central.push({ name, crc, size, offset });
    offset += local.length + size;
  }
  const cdParts = [];
  let cdSize = 0;
  for (const c of central) {
    const h = new Uint8Array(46 + c.name.length);
    const v = new DataView(h.buffer);
    v.setUint32(0, 0x02014b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 20, true);
    v.setUint16(8, 0x0800, true);
    v.setUint16(10, 0, true);
    v.setUint16(12, dosTime, true);
    v.setUint16(14, dosDate, true);
    v.setUint32(16, c.crc, true);
    v.setUint32(20, c.size, true);
    v.setUint32(24, c.size, true);
    v.setUint16(28, c.name.length, true);
    v.setUint32(42, c.offset, true);
    h.set(c.name, 46);
    cdParts.push(h);
    cdSize += h.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...cdParts, eocd], { type: 'application/zip' });
}

/* 解压单个条目：边解边计数，超过上限（防压缩炸弹）立刻中止，不把解压结果整块堆在内存里 */
const MAX_INFLATE = 512 * 1024 * 1024;
async function inflateRaw(u8, maxOut = MAX_INFLATE) {
  if (typeof DecompressionStream === 'undefined') throw new Error('这个浏览器不支持解压这个压缩包');
  const ds = new DecompressionStream('deflate-raw');
  const reader = new Blob([u8]).stream().pipeThrough(ds).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || !value.length) continue;
    total += value.length;
    if (total > maxOut) {
      try { await reader.cancel(); } catch (e) { /* ignore */ }
      throw new Error('压缩包内容太大了');
    }
    chunks.push(value);
  }
  return new Blob(chunks);
}

const MAX_ENTRIES = 20000;
const MAX_NAME = 512;

/* 读 zip 目录：返回 [{ name, size, blob }]。
   store（未压缩）的条目直接返回原 Blob 的切片（不读入内存）；deflate 条目才按需解压 */
export async function readZip(blob) {
  if (!(blob instanceof Blob) || blob.size < 22) throw new Error('不是有效的压缩包');
  if (blob.size > 700 * 1024 * 1024) throw new Error('文件太大了，超出可处理的范围');
  const tailLen = Math.min(blob.size, 65557);
  const tailStart = blob.size - tailLen;
  const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50 && i + 22 + tail.getUint16(i + 20, true) === tail.byteLength) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的压缩包');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) throw new Error('暂不支持过大的压缩包');
  if (count > MAX_ENTRIES) throw new Error('压缩包里的文件太多了');
  if (cdOff + cdSize > blob.size) throw new Error('压缩包目录损坏');
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const out = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw new Error('压缩包目录损坏');
    const method = cd.getUint16(p + 10, true);
    const compSize = cd.getUint32(p + 20, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const cmtLen = cd.getUint16(p + 32, true);
    const lho = cd.getUint32(p + 42, true);
    if (nameLen > MAX_NAME || p + 46 + nameLen + extraLen + cmtLen > cd.byteLength) throw new Error('压缩包目录损坏');
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    if (lho + 30 > blob.size || compSize === 0xFFFFFFFF) throw new Error('压缩包文件头损坏');
    const lh = new DataView(await blob.slice(lho, lho + 30).arrayBuffer());
    if (lh.getUint32(0, true) !== 0x04034b50) throw new Error('压缩包文件头损坏');
    const lName = lh.getUint16(26, true);
    const lExtra = lh.getUint16(28, true);
    const start = lho + 30 + lName + lExtra;
    if (start + compSize > blob.size) throw new Error('压缩包数据不完整');
    let entryBlob;
    if (method === 0) {
      entryBlob = blob.slice(start, start + compSize);
    } else if (method === 8) {
      entryBlob = await inflateRaw(new Uint8Array(await blob.slice(start, start + compSize).arrayBuffer()));
    } else {
      throw new Error('压缩包使用了不支持的压缩方式');
    }
    // 大小以实际数据为准（不轻信压缩包里声明的长度）
    out.push({ name, size: entryBlob.size, blob: entryBlob });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}
