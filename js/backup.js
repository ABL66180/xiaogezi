// 备份 / 分享包：打包成 zip、解析导入
import { db, setMeta, getMeta } from './db.js';
import { allData, getCategories, saveCategories, clearAllData } from './repo.js';
import { makeZip, readZip } from './zip.js';
import { uid, clamp, stamp, DEFAULT_CATEGORIES } from './util.js';

export const BACKUP_APP = 'xiaogezi';
export const BACKUP_VERSION = 1;

function safeFilePart(s) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '');
}

/* 生成备份 / 分享 zip。areaIds 为 null 表示导出全部 */
export async function buildBackup({ areaIds = null } = {}) {
  const data = await allData();
  const categories = await getCategories();
  const areas = areaIds ? data.areas.filter((a) => areaIds.includes(a.id)) : data.areas;
  const areaSet = new Set(areas.map((a) => a.id));
  const photos = data.photos.filter((p) => areaSet.has(p.areaId));
  const boxes = data.boxes.filter((b) => areaSet.has(b.areaId));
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
    const file = `photos/${p.id}.jpg`;
    files.push({ name: file, data: p.blob });
    json.photos.push({ id: p.id, areaId: p.areaId, caption: p.caption, sort: p.sort || 0, width: p.width, height: p.height, createdAt: p.createdAt, file });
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
      ip.push({ id: ph.id || uid('ip'), file, width: ph.width || 0, height: ph.height || 0 });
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
  let json;
  try {
    json = JSON.parse(new TextDecoder().decode(dataEntry.bytes));
  } catch (e) {
    throw new Error('备份里的数据清单损坏了');
  }
  if (!json || json.app !== BACKUP_APP) throw new Error('这不是小格子的备份文件');
  if ((json.version || 0) > BACKUP_VERSION) throw new Error('这个备份来自更新版本的小格子，请先更新应用');
  if (!Array.isArray(json.areas)) throw new Error('备份内容不完整');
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

  const blobOf = (name) => {
    const e = name ? files.get(name) : null;
    return e && e.bytes && e.bytes.length ? new Blob([e.bytes], { type: 'image/jpeg' }) : null;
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
    const blob = blobOf(p.file);
    if (!blob) continue;
    const pid = uid('p');
    photoMap.set(p.id, pid);
    photos.push({
      id: pid, areaId: aid, caption: String(p.caption || '照片').slice(0, 24), sort: p.sort || 0,
      createdAt: p.createdAt || now, blob, width: +p.width || 1200, height: +p.height || 900,
    });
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
      if (blob) ip.push({ id: uid('ip'), blob, width: +ph.width || 0, height: +ph.height || 0 });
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

  if (mode === 'overwrite') await clearAllData();
  await db.putMany('areas', areas);
  await db.putMany('photos', photos);
  await db.putMany('boxes', boxes);
  await db.putMany('items', items);

  const merged = Array.from(new Set([...beforeCats, ...(Array.isArray(json.categories) ? json.categories.map(String) : [])]));
  await saveCategories(merged.length ? merged : DEFAULT_CATEGORIES.slice());
  await setMeta('seeded', true);
  if (mode === 'overwrite') await setMeta('demo', false);
  return { areas: areas.length, photos: photos.length, boxes: boxes.length, items: items.length };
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
