// 数据仓库：所有页面只通过这里读写 IndexedDB
import { db, getMeta, setMeta } from './db.js';
import { uid, DEFAULT_CATEGORIES, clamp } from './util.js';

/* ---------- 读缓存 ----------
   同一屏里（首页/搜索/格子页/备注等）多次读数据只查一次库；任何写入后调用 invalidateData() 失效。
   约定：返回的对象只读，页面要改请自己复制一份（现有页面均遵守）。 */
let dataCache = null;
let catCache = null;

export function invalidateData() {
  dataCache = null;
  catCache = null;
}

export async function allData() {
  if (dataCache) return dataCache;
  const [areas, photos, boxes, items] = await Promise.all([
    db.all('areas'), db.all('photos'), db.all('boxes'), db.all('items'),
  ]);
  areas.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.createdAt - b.createdAt);
  photos.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.createdAt - b.createdAt);
  boxes.sort((a, b) => (a.createdAt - b.createdAt) || ((a.sort ?? 0) - (b.sort ?? 0)));
  items.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  dataCache = { areas, photos, boxes, items };
  return dataCache;
}

export function groupBy(arr, key) {
  const m = new Map();
  for (const x of arr) {
    const k = x[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

export async function getCategories() {
  if (!catCache) {
    const c = await getMeta('categories', null);
    catCache = (Array.isArray(c) && c.length ? c : DEFAULT_CATEGORIES.slice()).map(String);
  }
  return catCache.slice();
}

export async function saveCategories(list) {
  const clean = Array.from(new Set((Array.isArray(list) ? list : [])
    .map((x) => String(x).trim().slice(0, 24)).filter(Boolean))).slice(0, 40);
  await setMeta('categories', clean);
  catCache = null;
}

/* 分类改名：已放好的东西同步改成新分类名，返回改动件数 */
export async function renameCategory(oldName, newName) {
  const items = await db.all('items');
  const hit = items.filter((it) => it.category === oldName);
  const touched = new Set();
  for (const it of hit) {
    it.category = newName;
    it.updatedAt = Date.now();
    await db.put('items', it);
    touched.add(it.areaId);
  }
  for (const a of touched) await touchArea(a);
  invalidateData();
  return hit.length;
}

async function touchArea(areaId) {
  if (!areaId) return;
  const a = await db.get('areas', areaId);
  if (a) { a.updatedAt = Date.now(); await db.put('areas', a); }
}

/* ---------------- 最近删除（回收站） ----------------
   删掉的东西保留 7 天或最多 30 条（先到为准自动清），期间可以在「我的 → 最近删除」恢复。 */
export const TRASH_DAYS = 7;
export const TRASH_MAX = 30;
const TRASH_TTL = TRASH_DAYS * 864e5;

function snapCounts(snap) {
  let bytes = 0;
  let photos = 0;
  for (const p of snap.photos || []) {
    photos++;
    bytes += (p.blob ? p.blob.size : 0) + (p.thumb ? p.thumb.size : 0);
  }
  let items = 0;
  for (const it of snap.items || []) {
    items++;
    for (const ph of it.photos || []) {
      photos++;
      bytes += (ph.blob ? ph.blob.size : 0) + (ph.thumb ? ph.thumb.size : 0);
    }
  }
  return { areas: (snap.areas || []).length, boxes: (snap.boxes || []).length, items, photos, bytes };
}

/* 清掉过期的和超出条数上限的最旧记录；应用启动和每次删除时都会顺手调用 */
export async function purgeTrash() {
  try {
    const list = await db.all('trash');
    const now = Date.now();
    const alive = list.filter((t) => now - (t.at || 0) <= TRASH_TTL).sort((a, b) => (b.at || 0) - (a.at || 0));
    const keys = list.filter((t) => !alive.includes(t)).map((t) => t.id)
      .concat(alive.slice(TRASH_MAX).map((t) => t.id));
    if (keys.length) {
      await db.delMany('trash', keys);
      await db.delMany('trashData', keys);
    }
    return keys.length;
  } catch (e) {
    console.warn('[trash] 清理失败', e);
    return 0;
  }
}

async function trashPut(kind, label, snap) {
  const row = { id: uid('t'), kind, label: String(label || '').slice(0, 48), at: Date.now(), counts: snapCounts(snap) };
  await db.put('trash', row);
  await db.put('trashData', { id: row.id, snap });
  await purgeTrash();
  return row;
}

export async function listTrash() {
  const list = await db.all('trash');
  return list.sort((a, b) => (b.at || 0) - (a.at || 0));
}

export async function restoreTrash(id) {
  const row = await db.get('trashData', id);
  if (!row || !row.snap) return false;
  await putSnap(row.snap);
  await removeTrash(id);
  return true;
}

export async function removeTrash(id) {
  await db.del('trashData', id);
  await db.del('trash', id);
}

export async function clearTrash() {
  await db.clear('trash');
  await db.clear('trashData');
}

/* ---------------- 储物区 ---------------- */
function photoRow(areaId, p, i, now) {
  const row = {
    id: uid('p'), areaId, caption: String(p.caption || `照片 ${i + 1}`).slice(0, 24), sort: i + 1,
    createdAt: now + i, width: +p.width || 0, height: +p.height || 0,
    blob: p.blob || null, thumb: p.thumb || null,
  };
  if (p.src) row.src = String(p.src);
  return row;
}

export async function createArea({ name, photos }) {
  const now = Date.now();
  const existing = await db.all('areas');
  const sort = existing.reduce((m, a) => Math.max(m, a.sort || 0), 0) + 1;
  const area = { id: uid('a'), name: name.trim(), sort, createdAt: now, updatedAt: now };
  await db.put('areas', area);
  const rows = [];
  (photos || []).forEach((p, i) => rows.push(photoRow(area.id, p, i, now)));
  await db.putMany('photos', rows);
  invalidateData();
  return area.id;
}

export async function renameArea(areaId, name) {
  const a = await db.get('areas', areaId);
  if (!a) return;
  a.name = name.trim();
  a.updatedAt = Date.now();
  await db.put('areas', a);
  invalidateData();
}

export async function deleteArea(areaId) {
  const area = await db.get('areas', areaId);
  const photos = await db.byIndex('photos', 'areaId', areaId);
  const boxes = await db.byIndex('boxes', 'areaId', areaId);
  const items = await db.byIndex('items', 'areaId', areaId);
  await db.delMany('items', items.map((x) => x.id));
  await db.delMany('boxes', boxes.map((x) => x.id));
  await db.delMany('photos', photos.map((x) => x.id));
  await db.del('areas', areaId);
  invalidateData();
  // 返回被删掉的快照（调用方用于「撤销」），同时进「最近删除」保留 7 天
  const snap = { areas: area ? [area] : [], photos, boxes, items };
  const row = await trashPut('area', `储物区「${area ? area.name : '未命名'}」`, snap);
  snap.trashId = row.id;
  return snap;
}

export async function addPhoto(areaId, { blob, width, height, caption, thumb, src }) {
  const photos = await db.byIndex('photos', 'areaId', areaId);
  const sort = photos.reduce((m, p) => Math.max(m, p.sort || 0), 0) + 1;
  const row = {
    id: uid('p'), areaId, caption: String(caption || `照片 ${sort}`).slice(0, 24), sort,
    createdAt: Date.now(), width: +width || 0, height: +height || 0,
    blob: blob || null, thumb: thumb || null,
  };
  if (src) row.src = String(src);
  await db.put('photos', row);
  await touchArea(areaId);
  invalidateData();
  return row;
}

export async function updatePhotoCaption(photoId, caption) {
  const p = await db.get('photos', photoId);
  if (!p) return;
  p.caption = caption.trim();
  await db.put('photos', p);
  invalidateData();
}

/* 删除一张角度照片：连带删掉它上面的框和框里的东西（整张照片作为一个整体进最近删除） */
export async function deletePhoto(photoId) {
  const photo = await db.get('photos', photoId);
  const boxes = await db.byIndex('boxes', 'photoId', photoId);
  const items = [];
  for (const b of boxes) items.push(...await db.byIndex('items', 'boxId', b.id));
  await db.delMany('items', items.map((x) => x.id));
  await db.delMany('boxes', boxes.map((x) => x.id));
  await db.del('photos', photoId);
  if (photo) await touchArea(photo.areaId);
  invalidateData();
  const snap = { areas: [], photos: photo ? [photo] : [], boxes, items };
  if (photo) {
    const row = await trashPut('photo', `照片「${photo.caption || ''}」`, snap);
    snap.trashId = row.id;
  }
  return snap;
}

/* ---------------- 格子框 ---------------- */
export async function saveBox(box) {
  const now = Date.now();
  const b = { ...box };
  b.w = clamp(b.w, 0.04, 1);
  b.h = clamp(b.h, 0.04, 1);
  b.x = clamp(b.x, 0, 1 - b.w);
  b.y = clamp(b.y, 0, 1 - b.h);
  if (!b.id) {
    const siblings = await db.byIndex('boxes', 'photoId', b.photoId);
    b.id = uid('b');
    b.createdAt = now;
    b.sort = siblings.reduce((m, x) => Math.max(m, x.sort || 0), 0) + 1;
  }
  await db.put('boxes', b);
  await touchArea(b.areaId);
  invalidateData();
  return b;
}

export async function deleteBox(boxId) {
  const box = await db.get('boxes', boxId);
  if (!box) return null;
  const items = await db.byIndex('items', 'boxId', boxId);
  await db.delMany('items', items.map((x) => x.id));
  await db.del('boxes', boxId);
  await touchArea(box.areaId);
  invalidateData();
  const snap = { boxes: [box], items };
  const row = await trashPut('box', `格子「${box.name}」`, snap);
  snap.trashId = row.id;
  return snap;
}

/* ---------------- 物品 ---------------- */
/* 借出记录：只保留有借给谁的记录；backAt 为空表示还没归还 */
function cleanLoans(raw) {
  const list = Array.isArray(raw) ? raw.slice(-50) : [];
  const out = [];
  for (const l of list) {
    if (!l) continue;
    const who = String(l.who || '').trim().slice(0, 16);
    if (!who) continue;
    const outAt = Number(l.outAt) || Date.now();
    const backAt = l.backAt ? Number(l.backAt) : null;
    out.push({ id: l.id || uid('l'), who, outAt, backAt });
  }
  return out;
}

/* 当前持有人由最末一条未归还的借出记录决定；没有借出就是本人持有（''） */
export function holderFromLoans(loans) {
  const list = Array.isArray(loans) ? loans : [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (!list[i] || !list[i].who) continue;
    if (!list[i].backAt) return String(list[i].who);
  }
  return '';
}

function normalizeItem(raw) {
  const photos = (raw.photos || []).map((p) => ({
    id: p.id || uid('ip'), blob: p.blob || null, thumb: p.thumb || null, width: p.width || 0, height: p.height || 0,
  }));
  const qtyRaw = raw.qty === undefined || raw.qty === null || raw.qty === '' ? 1 : Number(raw.qty);
  const qty = clamp(Number.isFinite(qtyRaw) ? Math.round(qtyRaw) : 1, 0, 9999);
  const lowRaw = raw.low === undefined || raw.low === null || raw.low === '' ? null : Number(raw.low);
  const low = lowRaw != null && Number.isFinite(lowRaw) ? clamp(Math.round(lowRaw), 0, 9999) : null;
  const expire = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.expire || '')) ? String(raw.expire) : '';
  const loans = cleanLoans(raw.loans);
  return {
    name: String(raw.name || '').trim(),
    category: String(raw.category || '其他').trim() || '其他',
    note: String(raw.note || '').trim(),
    qty,
    unit: String(raw.unit || '个').trim() || '个',
    tags: Array.from(new Set((raw.tags || []).map((t) => String(t).trim()).filter(Boolean))).slice(0, 8),
    photos,
    expire,
    low,
    loans,
    holder: holderFromLoans(loans),
  };
}

export async function saveItem(raw) {
  const now = Date.now();
  const base = normalizeItem(raw);
  if (raw.id) {
    const old = await db.get('items', raw.id);
    if (!old) throw new Error('这件东西已经不在啦');
    const next = { ...old, ...base, updatedAt: now };
    if (raw.boxId && raw.boxId !== old.boxId) {
      next.boxId = raw.boxId;
      next.areaId = raw.areaId || old.areaId;
    }
    await db.put('items', next);
    if (next.areaId !== old.areaId) await touchArea(old.areaId);
    invalidateData();
    return next;
  }
  const item = {
    id: uid('i'), boxId: raw.boxId, areaId: raw.areaId, ...base,
    createdAt: now, updatedAt: now,
  };
  await db.put('items', item);
  invalidateData();
  return item;
}

export async function deleteItem(itemId) {
  const it = await db.get('items', itemId);
  if (!it) return null;
  await db.del('items', itemId);
  await touchArea(it.areaId);
  invalidateData();
  const snap = { items: [it] };
  const row = await trashPut('item', `「${it.name}」`, snap);
  snap.trashId = row.id;
  return snap;
}

/* ---------- 批量操作（盒子页 / 搜索页多选后调用） ---------- */
export async function deleteItems(ids) {
  const list = [];
  for (const id of Array.from(new Set(ids || []))) {
    const it = await db.get('items', id);
    if (it) list.push(it);
  }
  if (!list.length) return { items: [] };
  await db.delMany('items', list.map((x) => x.id));
  for (const areaId of new Set(list.map((x) => x.areaId))) await touchArea(areaId);
  invalidateData();
  const snap = { items: list };
  const label = list.length === 1 ? `「${list[0].name}」` : `${list.length} 件东西`;
  const row = await trashPut('items', label, snap);
  snap.trashId = row.id;
  return snap;
}

/* 把选中的东西搬到另一个格子；返回实际搬动的件数（已经在目标格子的不计） */
export async function moveItems(ids, boxId) {
  const box = await db.get('boxes', boxId);
  if (!box) throw new Error('要搬去的格子不在了');
  const now = Date.now();
  const touched = new Set();
  let moved = 0;
  for (const id of Array.from(new Set(ids || []))) {
    const it = await db.get('items', id);
    if (!it || it.boxId === box.id) continue;
    if (it.areaId) touched.add(it.areaId);
    it.boxId = box.id;
    it.areaId = box.areaId;
    it.updatedAt = now;
    await db.put('items', it);
    moved++;
  }
  touched.add(box.areaId);
  for (const a of touched) await touchArea(a);
  invalidateData();
  return moved;
}

export async function setItemsCategory(ids, category) {
  const cat = String(category || '').trim().slice(0, 12);
  if (!cat) throw new Error('分类名不能为空');
  const now = Date.now();
  const touched = new Set();
  let n = 0;
  for (const id of Array.from(new Set(ids || []))) {
    const it = await db.get('items', id);
    if (!it || it.category === cat) continue;
    it.category = cat;
    it.updatedAt = now;
    await db.put('items', it);
    if (it.areaId) touched.add(it.areaId);
    n++;
  }
  for (const a of touched) await touchArea(a);
  invalidateData();
  return n;
}

/* 把快照原样写回数据库（撤销 / 最近删除恢复共用） */
async function putSnap(snap) {
  if (snap.areas && snap.areas.length) await db.putMany('areas', snap.areas);
  if (snap.photos && snap.photos.length) await db.putMany('photos', snap.photos);
  if (snap.boxes && snap.boxes.length) await db.putMany('boxes', snap.boxes);
  if (snap.items && snap.items.length) await db.putMany('items', snap.items);
  const areaIds = new Set();
  for (const k of ['areas', 'boxes', 'items']) for (const x of snap[k] || []) if (x.areaId) areaIds.add(x.areaId);
  for (const id of areaIds) await touchArea(id);
  invalidateData();
}

/* 撤销删除：把 deleteArea / deleteBox / deleteItem 返回的快照原样放回去，并从最近删除里移除 */
export async function restoreDeleted(snap) {
  if (!snap) return false;
  await putSnap(snap);
  if (snap.trashId) {
    try { await removeTrash(snap.trashId); } catch (e) { /* ignore */ }
  }
  return true;
}

export async function moveItem(itemId, boxId) {
  const [it, box] = await Promise.all([db.get('items', itemId), db.get('boxes', boxId)]);
  if (!it || !box) return false;
  it.boxId = box.id;
  it.areaId = box.areaId;
  it.updatedAt = Date.now();
  await db.put('items', it);
  await touchArea(box.areaId);
  invalidateData();
  return true;
}

/* ---------------- 概览统计 ---------------- */
export async function stats() {
  const data = await allData();
  let bytes = 0;
  for (const p of data.photos) {
    bytes += (p.blob ? p.blob.size : 0) + (p.thumb ? p.thumb.size : 0);
  }
  let extraPhotos = 0;
  for (const it of data.items) {
    for (const ph of it.photos || []) {
      bytes += (ph.blob ? ph.blob.size : 0) + (ph.thumb ? ph.thumb.size : 0);
      extraPhotos++;
    }
  }
  let trashCount = 0;
  let trashBytes = 0;
  try {
    const trash = await db.all('trash');
    trashCount = trash.length;
    trashBytes = trash.reduce((s, t) => s + ((t.counts && t.counts.bytes) || 0), 0);
  } catch (e) { /* ignore */ }
  return {
    areas: data.areas.length, boxes: data.boxes.length, items: data.items.length,
    photos: data.photos.length + extraPhotos, bytes, trashCount, trashBytes,
  };
}

/* 清空全部数据（保留分类默认值），并标记不再播种示例 */
export async function clearAllData() {
  await db.clearAll();
  await setMeta('seeded', true);
  await setMeta('demo', false);
  await setMeta('lastBackup', null);
  await setMeta('categories', DEFAULT_CATEGORIES.slice());
  invalidateData();
}

/* 请求持久化存储，降低被系统回收的概率；结果记进 meta 供「关于」展示 */
export async function requestPersistence() {
  let ok = false;
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      ok = already ? true : await navigator.storage.persist();
    }
  } catch (e) { /* ignore */ }
  try { await setMeta('persisted', !!ok); } catch (e) { /* ignore */ }
  return ok;
}

export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage || 0, quota: e.quota || 0 };
    }
  } catch (e) { /* ignore */ }
  return { usage: 0, quota: 0 };
}
