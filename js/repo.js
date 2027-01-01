// 数据仓库：所有页面只通过这里读写 IndexedDB
import { db, getMeta, setMeta } from './db.js';
import { uid, DEFAULT_CATEGORIES, clamp } from './util.js';

export async function allData() {
  const [areas, photos, boxes, items] = await Promise.all([
    db.all('areas'), db.all('photos'), db.all('boxes'), db.all('items'),
  ]);
  areas.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.createdAt - b.createdAt);
  photos.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.createdAt - b.createdAt);
  boxes.sort((a, b) => (a.createdAt - b.createdAt) || ((a.sort ?? 0) - (b.sort ?? 0)));
  items.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  return { areas, photos, boxes, items };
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
  const c = await getMeta('categories', null);
  return Array.isArray(c) && c.length ? c : DEFAULT_CATEGORIES.slice();
}

export async function saveCategories(list) {
  await setMeta('categories', list);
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
  return hit.length;
}

async function touchArea(areaId) {
  if (!areaId) return;
  const a = await db.get('areas', areaId);
  if (a) { a.updatedAt = Date.now(); await db.put('areas', a); }
}

/* ---------------- 储物区 ---------------- */
export async function createArea({ name, photos }) {
  const now = Date.now();
  const existing = await db.all('areas');
  const sort = existing.reduce((m, a) => Math.max(m, a.sort || 0), 0) + 1;
  const area = { id: uid('a'), name: name.trim(), sort, createdAt: now, updatedAt: now };
  await db.put('areas', area);
  const rows = [];
  (photos || []).forEach((p, i) => {
    rows.push({
      id: uid('p'), areaId: area.id, caption: p.caption || `照片 ${i + 1}`, sort: i + 1,
      createdAt: now + i, blob: p.blob, width: p.width, height: p.height,
    });
  });
  await db.putMany('photos', rows);
  return area.id;
}

export async function renameArea(areaId, name) {
  const a = await db.get('areas', areaId);
  if (!a) return;
  a.name = name.trim();
  a.updatedAt = Date.now();
  await db.put('areas', a);
}

export async function deleteArea(areaId) {
  const photos = await db.byIndex('photos', 'areaId', areaId);
  const boxes = await db.byIndex('boxes', 'areaId', areaId);
  const items = await db.byIndex('items', 'areaId', areaId);
  await db.delMany('items', items.map((x) => x.id));
  await db.delMany('boxes', boxes.map((x) => x.id));
  await db.delMany('photos', photos.map((x) => x.id));
  await db.del('areas', areaId);
}

export async function addPhoto(areaId, { blob, width, height, caption }) {
  const photos = await db.byIndex('photos', 'areaId', areaId);
  const sort = photos.reduce((m, p) => Math.max(m, p.sort || 0), 0) + 1;
  const row = {
    id: uid('p'), areaId, caption: caption || `照片 ${sort}`, sort,
    createdAt: Date.now(), blob, width, height,
  };
  await db.put('photos', row);
  await touchArea(areaId);
  return row;
}

export async function updatePhotoCaption(photoId, caption) {
  const p = await db.get('photos', photoId);
  if (!p) return;
  p.caption = caption.trim();
  await db.put('photos', p);
}

/* 删除一张角度照片：连带删掉它上面的框和框里的东西 */
export async function deletePhoto(photoId) {
  const boxes = await db.byIndex('boxes', 'photoId', photoId);
  for (const b of boxes) await deleteBox(b.id);
  const photo = await db.get('photos', photoId);
  await db.del('photos', photoId);
  if (photo) await touchArea(photo.areaId);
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
  return b;
}

export async function deleteBox(boxId) {
  const box = await db.get('boxes', boxId);
  if (!box) return;
  const items = await db.byIndex('items', 'boxId', boxId);
  await db.delMany('items', items.map((x) => x.id));
  await db.del('boxes', boxId);
  await touchArea(box.areaId);
}

/* ---------------- 物品 ---------------- */
function normalizeItem(raw) {
  const photos = (raw.photos || []).map((p) => ({
    id: p.id || uid('ip'), blob: p.blob, width: p.width || 0, height: p.height || 0,
  }));
  return {
    name: String(raw.name || '').trim(),
    category: String(raw.category || '其他').trim() || '其他',
    note: String(raw.note || '').trim(),
    qty: Math.max(1, Math.round(Number(raw.qty) || 1)),
    unit: String(raw.unit || '个').trim() || '个',
    tags: Array.from(new Set((raw.tags || []).map((t) => String(t).trim()).filter(Boolean))).slice(0, 8),
    photos,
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
    return next;
  }
  const item = {
    id: uid('i'), boxId: raw.boxId, areaId: raw.areaId, ...base,
    createdAt: now, updatedAt: now,
  };
  await db.put('items', item);
  return item;
}

export async function deleteItem(itemId) {
  const it = await db.get('items', itemId);
  await db.del('items', itemId);
  if (it) await touchArea(it.areaId);
}

export async function moveItem(itemId, boxId) {
  const [it, box] = await Promise.all([db.get('items', itemId), db.get('boxes', boxId)]);
  if (!it || !box) return false;
  it.boxId = box.id;
  it.areaId = box.areaId;
  it.updatedAt = Date.now();
  await db.put('items', it);
  await touchArea(box.areaId);
  return true;
}

/* ---------------- 概览统计 ---------------- */
export async function stats() {
  const data = await allData();
  let bytes = 0;
  for (const p of data.photos) bytes += p.blob ? p.blob.size : 0;
  let extraPhotos = 0;
  for (const it of data.items) {
    for (const ph of it.photos || []) { bytes += ph.blob ? ph.blob.size : 0; extraPhotos++; }
  }
  return {
    areas: data.areas.length, boxes: data.boxes.length, items: data.items.length,
    photos: data.photos.length + extraPhotos, bytes,
  };
}

/* 清空全部数据（保留分类默认值），并标记不再播种示例 */
export async function clearAllData() {
  await db.clearAll();
  await setMeta('seeded', true);
  await setMeta('demo', false);
  await setMeta('lastBackup', null);
  await setMeta('categories', DEFAULT_CATEGORIES.slice());
}

/* 请求持久化存储，降低被系统回收的概率 */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* ignore */ }
  return false;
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
