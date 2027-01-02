// 备份 / 分享包：打包成 zip、解析导入
import { db, setMeta, getMeta } from './db.js';
import { allData, getCategories, invalidateData } from './repo.js';
import { makeZip, readZip } from './zip.js';
import { uid, clamp, stamp, DEFAULT_CATEGORIES } from './util.js';

export const BACKUP_APP = 'xiaogezi';
/* v2（v1.3 起）：照片行多了 src（示例图引用）与 thumbFile / itemthumbs；老版本应用看到 version 2 > 1
   会明确提示「来自更新版本，请先更新应用」，而不是导到一半缺照片文件报错。新应用继续兼容读 v1 */
export const BACKUP_VERSION = 2;

/* 示例照片只以 ./seed/xxx.jpg 引用存在；导入时只认这种站内固定路径，防止被塞入外部链接 */
const SEED_SRC_RE = /^\.\/seed\/[a-z0-9-]+\.jpg$/;
const MAX_DATA_JSON = 64 * 1024 * 1024;

function safeFilePart(s) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '');
}

/* 生成备份 / 分享 zip。areaIds 为 null 表示导出全部
   示例照片（photo.src）只导出引用不导出图片；每张照片的缩略图（thumb）一并导出 */
export async function buildBackup({ areaIds = null } = {}) {
  const data = await allData();
  const categories = await getCategories();
  const areas = areaIds ? data.areas.filter((a) => areaIds.includes(a.id)) : data.areas;
  const areaSet = new Set(areas.map((a) => a.id));
  const photos = data.photos.filter((p) => areaSet.has(p.areaId));
  const boxes = data.boxes.filter((b) => b.areaId && areaSet.has(b.areaId));
  const itemRows = data.items.filter((i) => areaSet.has(i.areaId));

  const files = [];
  const json = {
    app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: new Date().toISOString(),
    kind: areaIds ? 'share' : 'backup',
    categories, areas: [], photos: [], boxes: [], items: [],
  };
  for (const a of areas) {
    json.areas.push({ id: a.id, name: a.name, sort: a.sort || 0, createdAt: a.createdAt, updatedAt: a.updatedAt });
  }
  for (const p of photos) {
    const row = { id: p.id, areaId: p.areaId, caption: p.caption, sort: p.sort || 0, width: p.width, height: p.height, createdAt: p.createdAt };
    if (p.src && !p.blob) {
      row.src = p.src; // 示例照片：只记引用
      json.photos.push(row);
      continue;
    }
    if (!p.blob) continue;
    const file = `photos/${p.id}.jpg`;
    files.push({ name: file, data: p.blob });
    row.file = file;
    if (p.thumb) {
      row.thumbFile = `thumbs/${p.id}.jpg`;
      files.push({ name: row.thumbFile, data: p.thumb });
    }
    json.photos.push(row);
  }
  for (const b of boxes) {
    json.boxes.push({ id: b.id, areaId: b.areaId, photoId: b.photoId, name: b.name, color: b.color, x: b.x, y: b.y, w: b.w, h: b.h, sort: b.sort || 0, createdAt: b.createdAt });
  }
  for (const it of itemRows) {
    const ip = [];
    (it.photos || []).forEach((ph, idx) => {
      if (!ph || !ph.blob) return;
      const file = `itemphotos/${ph.id || `${it.id}_${idx}`}.jpg`;
      files.push({ name: file, data: ph.blob });
      const row = { id: ph.id || uid('ip'), file, width: ph.width || 0, height: ph.height || 0 };
      if (ph.thumb) {
        row.thumbFile = `itemthumbs/${ph.id || `${it.id}_${idx}`}.jpg`;
        files.push({ name: row.thumbFile, data: ph.thumb });
      }
      ip.push(row);
    });
    json.items.push({
      id: it.id, areaId: it.areaId, boxId: it.boxId, name: it.name, category: it.category,
      note: it.note || '', qty: it.qty == null ? 1 : it.qty, unit: it.unit || '个', tags: it.tags || [],
      expire: it.expire || '', low: it.low == null ? null : it.low,
      loans: (it.loans || []).map((l) => ({ who: l.who, outAt: l.outAt, backAt: l.backAt || null })),
      holder: it.holder || '',
      createdAt: it.createdAt, updatedAt: it.updatedAt, photos: ip,
    });
  }
  const blob = await makeZip([{ name: 'data.json', data: JSON.stringify(json) }, ...files]);
  const st = stamp(new Date());
  const single = areaIds && areas.length === 1 ? `-${safeFilePart(areas[0].name)}` : '';
  const filename = `小格子${areaIds ? '分享包' : '备份'}${single}-${st.date}-${st.time}.zip`;
  return { blob, filename, counts: { areas: areas.length, boxes: boxes.length, items: itemRows.length, photos: photos.length } };
}

export async function inspectBackup(file) {
  if (!file) throw new Error('没有选文件');
  if (file.size > 600 * 1024 * 1024) throw new Error('文件太大了，超出可处理的范围');
  const entries = await readZip(file);
  const map = new Map(entries.map((e) => [e.name, e]));
  const dataEntry = map.get('data.json') || map.get('./data.json');
  if (!dataEntry) throw new Error('这个文件里没有数据清单，可能不是小格子的备份');
  if (dataEntry.blob.size > MAX_DATA_JSON) throw new Error('备份里的数据清单太大了，无法处理');
  let json;
  try {
    json = JSON.parse(await dataEntry.blob.text());
  } catch (e) {
    throw new Error('备份里的数据清单损坏了');
  }
  if (!json || json.app !== BACKUP_APP) throw new Error('这不是小格子的备份文件');
  if ((json.version || 0) > BACKUP_VERSION) throw new Error('这个备份来自更新版本的小格子，请先更新应用');
  if (!Array.isArray(json.areas)) throw new Error('备份内容不完整');
  if (Number(json.areas.length) > 5000 || Number((json.items || []).length) > 200000 || Number((json.photos || []).length) > 100000) {
    throw new Error('备份内容异常，没法导入');
  }
  return { json, files: map };
}

/* mode: 'merge' 合并进来（重名 id 自动换新）/ 'overwrite' 先清空再导入 */
export async function importBackup(file, mode = 'merge') {
  const { json, files } = await inspectBackup(file);
  const srcAreas = (json.areas || []).filter((a) => a && a.id);
  // 先把文件校验、解包、行数据都准备好，再决定是否清空现有数据：
  // 这样空备份 / 损坏文件不会出现「先清空再报错」把用户数据弄丢的情况
  if (!srcAreas.length) throw new Error('这个备份里没有储物区');
  const existing = mode === 'overwrite' ? [] : await db.all('areas');
  const existingIds = new Set(existing.map((a) => a.id));
  const beforeCats = mode === 'overwrite' ? [] : await getCategories();

  /* zip 里的照片是原文件的按需切片，不整包读进内存；切片转成 image/jpeg 后原样入库 */
  const blobOf = (name) => {
    if (!name) return null;
    const e = files.get(String(name));
    if (!e || !e.blob || !e.size) return null;
    return e.blob.slice(0, e.size, 'image/jpeg');
  };

  const areaMap = new Map();
  const usedAreaIds = new Set();
  const areas = [];
  let sortBase = mode === 'overwrite' ? 0 : existing.reduce((m, a) => Math.max(m, a.sort || 0), 0);
  const now = Date.now();
  for (const a of srcAreas) {
    let nid = a.id;
    if (mode === 'merge' && existingIds.has(nid)) nid = uid('a');
    if (usedAreaIds.has(nid)) nid = uid('a');
    usedAreaIds.add(nid);
    areaMap.set(a.id, nid);
    areas.push({ id: nid, name: String(a.name || '储物区').slice(0, 30) || '储物区', sort: ++sortBase, createdAt: a.createdAt || now, updatedAt: now });
  }

  const photoMap = new Map();
  const photos = [];
  for (const p of json.photos || []) {
    const aid = areaMap.get(p.areaId);
    if (!aid) continue;
    const base = {
      caption: String(p.caption || '照片').slice(0, 24), sort: p.sort || 0,
      createdAt: p.createdAt || now, width: +p.width || 720, height: +p.height || 540,
    };
    const blob = blobOf(p.file);
    if (blob) {
      const thumb = blobOf(p.thumbFile);
      const pid = uid('p');
      photoMap.set(p.id, pid);
      photos.push({ id: pid, areaId: aid, ...base, blob, thumb });
      continue;
    }
    // 示例照片：只接受站内固定的 ./seed/xxx.jpg 引用
    const src = String(p.src || '');
    if (!p.file && SEED_SRC_RE.test(src)) {
      const pid = uid('p');
      photoMap.set(p.id, pid);
      photos.push({ id: pid, areaId: aid, ...base, blob: null, thumb: null, src });
    }
  }

  const boxMap = new Map();
  const boxes = [];
  for (const b of json.boxes || []) {
    const pid = photoMap.get(b.photoId);
    if (!pid) continue;
    const aid = areaMap.get(b.areaId);
    if (!aid) continue;
    const x = clamp(+b.x || 0, 0, 0.96);
    const y = clamp(+b.y || 0, 0, 0.96);
    const w = clamp(+b.w || 0.1, 0.04, 1 - x);
    const h = clamp(+b.h || 0.1, 0.04, 1 - y);
    const bid = uid('b');
    boxMap.set(b.id, { id: bid, areaId: aid });
    boxes.push({
      id: bid, areaId: aid, photoId: pid, name: String(b.name || '格子').slice(0, 20) || '格子',
      color: b.color || 'yellow', x, y, w, h, sort: b.sort || 0, createdAt: b.createdAt || now,
    });
  }

  const items = [];
  for (const it of json.items || []) {
    const bx = boxMap.get(it.boxId);
    if (!bx) continue;
    const ip = [];
    for (const ph of it.photos || []) {
      const blob = blobOf(ph.file);
      if (blob) ip.push({ id: uid('ip'), blob, thumb: blobOf(ph.thumbFile), width: +ph.width || 0, height: +ph.height || 0 });
    }
    const qtyN = Number(it.qty);
    const lowN = it.low == null || it.low === '' ? null : Number(it.low);
    const loans = [];
    for (const l of (Array.isArray(it.loans) ? it.loans.slice(-50) : [])) {
      if (!l) continue;
      const who = String(l.who || '').trim().slice(0, 16);
      if (!who) continue;
      loans.push({ id: uid('l'), who, outAt: Number(l.outAt) || now, backAt: l.backAt ? Number(l.backAt) : null });
    }
    let holder = '';
    for (let i = loans.length - 1; i >= 0; i--) { if (!loans[i].backAt) { holder = loans[i].who; break; } }
    items.push({
      id: uid('i'), areaId: bx.areaId, boxId: bx.id,
      name: String(it.name || '东西').slice(0, 40) || '东西',
      category: String(it.category || '其他').slice(0, 12) || '其他',
      note: String(it.note || '').slice(0, 300),
      qty: clamp(Number.isFinite(qtyN) ? Math.round(qtyN) : 1, 0, 9999),
      unit: String(it.unit || '个').slice(0, 6) || '个',
      tags: Array.isArray(it.tags) ? it.tags.slice(0, 8).map((t) => String(t).slice(0, 12)).filter(Boolean) : [],
      expire: /^\d{4}-\d{2}-\d{2}$/.test(String(it.expire || '')) ? String(it.expire) : '',
      low: lowN != null && Number.isFinite(lowN) ? clamp(Math.round(lowN), 0, 9999) : null,
      loans, holder,
      photos: ip, createdAt: it.createdAt || now, updatedAt: it.updatedAt || now,
    });
  }

  const backupCats = Array.isArray(json.categories) ? json.categories.slice(0, 200).map((c) => String(c).slice(0, 24)) : [];
  const finalCats = Array.from(new Set([...beforeCats, ...backupCats]
    .map((x) => String(x).trim().slice(0, 24)).filter(Boolean))).slice(0, 40);

  // 两种「保护备份」（导入前 / 整理旧照片前）不能被覆盖导入一起清掉：
  // 覆盖时只删掉需要重置的 meta 键，保护备份原样留在库里（既省空间，失败时也还在）；
  // 用掉它们由 restorePreImport / restorePreSlim 在恢复成功后再清除
  const keepMetaKeys = new Set(['preImport', 'preSlim']);
  const oldMeta = mode === 'overwrite' ? await db.all('meta') : [];

  // 覆盖清理 + 写入放进同一个多表事务：中途失败（空间不足/中断）整体回滚，
  // 原来的数据与保护备份都保持原样，不会出现「清空了却只导进一半」
  await db.tx(['areas', 'photos', 'boxes', 'items', 'meta', 'trash', 'trashData'], (st) => {
    if (mode === 'overwrite') {
      st.areas.clear(); st.photos.clear(); st.boxes.clear(); st.items.clear();
      st.trash.clear(); st.trashData.clear();
      for (const row of oldMeta) {
        if (row && row.key && !keepMetaKeys.has(row.key)) st.meta.delete(row.key);
      }
      st.meta.put({ key: 'lastBackup', value: null });
      st.meta.put({ key: 'demo', value: false });
    }
    for (const row of areas) st.areas.put(row);
    for (const row of photos) st.photos.put(row);
    for (const row of boxes) st.boxes.put(row);
    for (const row of items) st.items.put(row);
    st.meta.put({ key: 'categories', value: finalCats.length ? finalCats : DEFAULT_CATEGORIES.slice() });
    st.meta.put({ key: 'seeded', value: true });
  });
  invalidateData();
  return { areas: areas.length, photos: photos.length, boxes: boxes.length, items: items.length };
}

/* ---------------- 导入前自动保护 ----------------
   覆盖导入会清掉现有数据，导入前先把当前数据整份存进 meta.preImport（Blob 直接放 IndexedDB），
   万一导错了可以在「我的 → 备份与恢复」里一键恢复到导入前。只保留最近一次。 */
export async function savePreImport() {
  try {
    const data = await allData();
    if (!data.areas.length) return null;
    const { blob, counts } = await buildBackup();
    const info = { at: Date.now(), counts, size: blob.size };
    await db.put('meta', { key: 'preImport', value: { ...info, blob } });
    return info;
  } catch (e) {
    console.warn('[backup] 导入前保护备份没做成', e);
    return null;
  }
}

export async function getPreImport() {
  try {
    const row = await getMeta('preImport', null);
    if (row && row.blob) return row;
  } catch (e) { /* ignore */ }
  return null;
}

export async function clearPreImport() {
  await setMeta('preImport', null);
}

/* 恢复到导入前的数据（会覆盖当前数据） */
export async function restorePreImport() {
  const row = await getPreImport();
  if (!row) throw new Error('没有导入前的保护备份了');
  const n = await importBackup(row.blob, 'overwrite');
  try { await clearPreImport(); } catch (e) { console.warn('[backup] 恢复后清理导入前保护备份失败', e); }
  return n;
}

/* ---------------- 整理旧照片前的保护备份 ----------------
   和「导入前保护备份」是两回事，各存各的 key（meta.preSlim），互不覆盖。
   整理旧照片前把整份数据存一份，万一整理后不满意可以在「整理旧照片」页一键恢复。 */
export async function savePreSlim() {
  try {
    const data = await allData();
    if (!data.areas.length) return null;
    const { blob, counts } = await buildBackup();
    const info = { at: Date.now(), counts, size: blob.size };
    await db.put('meta', { key: 'preSlim', value: { ...info, blob } });
    return info;
  } catch (e) {
    console.warn('[backup] 整理前保护备份没做成', e);
    return null;
  }
}

export async function getPreSlim() {
  try {
    const row = await getMeta('preSlim', null);
    if (row && row.blob) return row;
  } catch (e) { /* ignore */ }
  return null;
}

export async function clearPreSlim() {
  await setMeta('preSlim', null);
}

/* 恢复到整理旧照片之前的数据（会覆盖当前数据，并消耗掉这份备份） */
export async function restorePreSlim() {
  const row = await getPreSlim();
  if (!row) throw new Error('没有整理前的保护备份了');
  const n = await importBackup(row.blob, 'overwrite');
  try { await clearPreSlim(); } catch (e) { console.warn('[backup] 恢复后清理整理前保护备份失败', e); }
  return n;
}

/* 触发浏览器下载 */
export function downloadBlob(blob, filename) {
  // 安卓安装包（WebView 壳）里 <a download> 对 blob: 无效，改走原生「保存到」对话框
  if (window.__xgNative && window.XgzBridge && typeof window.XgzBridge.saveFile === 'function') {
    try {
      const fr = new FileReader();
      fr.onload = () => {
        const raw = String(fr.result || '');
        const b64 = raw.slice(raw.indexOf(',') + 1);
        window.XgzBridge.saveFile(filename, b64);
      };
      fr.onerror = () => { try { window.XgzBridge.toast('文件读取失败'); } catch (e) { /* ignore */ } };
      fr.readAsDataURL(blob);
      return;
    } catch (e) { /* 回退到浏览器下载 */ }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 30000);
}

export async function shareBlob(blob, filename, title = '小格子文件') {
  try {
    const file = new File([blob], filename, { type: blob.type || 'application/zip' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
      await navigator.share({ files: [file], title, text: '用小格子里的「导入」或「接收别人的储物柜」打开这个文件。' });
      return true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return true; // 用户自己取消了分享
    console.warn('[share]', e);
  }
  return false;
}

/* 读取导入文件时，隐藏 input 的便捷封装 */
export function pickZipFile() {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.zip,application/zip,application/x-zip-compressed';
    inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
    document.body.appendChild(inp);
    let done = false;
    const finish = (f) => { if (done) return; done = true; inp.remove(); resolve(f || null); };
    inp.addEventListener('change', () => finish(inp.files && inp.files[0]));
    inp.addEventListener('cancel', () => finish(null));
    try { inp.click(); } catch (e) { finish(null); }
  });
}

export async function lastBackupAt() {
  return getMeta('lastBackup', null);
}
