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
      await db.tx(['trash', 'trashData'], (st) => {
        for (const k of keys) { st.trash.delete(k); st.trashData.delete(k); }
      });
    }
    return keys.length;
  } catch (e) {
    console.warn('[trash] 清理失败', e);
    return 0;
  }
}

function trashRowOf(kind, label, snap) {
  return { id: uid('t'), kind, label: String(label || '').slice(0, 48), at: Date.now(), counts: snapCounts(snap) };
}

/* 删除类操作统一走这里：把「写回收站快照」和「删正式数据」放进同一个多表事务，
   任一步失败整体回滚；不会再出现东西已删掉、回收站里却找不到的情况 */
async function commitDelete(kind, label, snap, dels, touchAreaIds = []) {
  const row = trashRowOf(kind, label, snap);
  const touched = [];
  for (const id of new Set(touchAreaIds.filter(Boolean))) {
    const a = await db.get('areas', id);
    if (a) { a.updatedAt = Date.now(); touched.push(a); }
  }
  const stores = ['trash', 'trashData'];
  for (const d of dels) stores.push(d.store);
  if (touched.length) stores.push('areas');
  await db.tx(stores, (st) => {
    st.trash.put(row);
    st.trashData.put({ id: row.id, snap });
    for (const d of dels) for (const k of d.keys) st[d.store].delete(k);
    for (const a of touched) st.areas.put(a);
  });
  snap.trashId = row.id;
  invalidateData();
  await purgeTrash();
  return snap;
}

export async function listTrash() {
  const list = await db.all('trash');
  return list.sort((a, b) => (b.at || 0) - (a.at || 0));
}

/* ---------- 恢复时的父级检查 ----------
   记录之间靠「物品 → 格子 → 照片 → 储物区」挂在一起。删掉的东西在回收站里放久了，
   它依赖的父级可能已经被彻底删掉/过期清掉，直接写回就会变成看不见的孤儿。
   这里逐级检查：库里还在就直接放回；不在库里但回收站里还有能补上的记录，就一起恢复；
   彻底没了：物品可以换一个格子放回（由调用方选格子传 fallbackBoxId），
   格子 / 照片没法换归属，只能告诉调用方缺的是哪一级。 */
function snapHas(snap, key, id) {
  return !!snap && (snap[key] || []).some((x) => x && x.id === id);
}

/* 在本条记录和已经决定要一起恢复的父级记录里找一个 id（同一条记录里可能同时带着格子与它的照片） */
function pickInSnaps(ctx, key, id) {
  for (const s of [ctx.own].concat(ctx.extra.map((t) => t.snap))) {
    const hit = ((s && s[key]) || []).find((x) => x && x.id === id);
    if (hit) return hit;
  }
  return null;
}

async function findTrashWith(key, id, skip) {
  const rows = await db.all('trashData');
  for (const row of rows) {
    if (!row || !row.snap || skip.has(row.id)) continue;
    if ((row.snap[key] || []).some((x) => x && x.id === id)) return row;
  }
  return null;
}

async function areaResolvable(areaId, ctx) {
  if (!areaId) return false;
  if (pickInSnaps(ctx, 'areas', areaId) || await db.get('areas', areaId)) return true;
  const t = await findTrashWith('areas', areaId, ctx.skip);
  if (!t) return false;
  ctx.skip.add(t.id);
  ctx.extra.push(t);
  return true;
}

async function photoResolvable(photoId, ctx) {
  if (!photoId) return false;
  let p = pickInSnaps(ctx, 'photos', photoId) || await db.get('photos', photoId);
  if (!p) {
    const t = await findTrashWith('photos', photoId, ctx.skip);
    if (!t) return false;
    ctx.skip.add(t.id);
    ctx.extra.push(t);
    p = (t.snap.photos || []).find((x) => x && x.id === photoId);
  }
  return !!p && await areaResolvable(p.areaId, ctx);
}

async function boxResolvable(boxId, ctx) {
  if (!boxId) return false;
  let b = pickInSnaps(ctx, 'boxes', boxId) || await db.get('boxes', boxId);
  if (!b) {
    const t = await findTrashWith('boxes', boxId, ctx.skip);
    if (!t) return false;
    ctx.skip.add(t.id);
    ctx.extra.push(t);
    b = (t.snap.boxes || []).find((x) => x && x.id === boxId);
  }
  return !!b && await photoResolvable(b.photoId, ctx) && await areaResolvable(b.areaId, ctx);
}

/* 一条回收站记录的名字：先看它「整份删掉」的是什么（储物区 > 照片 > 格子 > 东西），
   因为照片/格子的快照里还会带上被连带删掉的下一级 */
function trashKindLabel(snap) {
  if (snap.areas && snap.areas.length) return `储物区「${snap.areas[0].name || '未命名'}」`;
  if (snap.photos && snap.photos.length) return `照片「${snap.photos[0].caption || ''}」`;
  if (snap.boxes && snap.boxes.length) return `格子「${snap.boxes[0].name || '未命名'}」`;
  if (snap.items && snap.items.length) return snap.items.length > 1 ? `${snap.items.length} 件东西` : `「${snap.items[0].name || ''}」`;
  return '记录';
}

/* 恢复一条最近删除。返回：
   { ok:true, extras:[名称…], moved } —— 恢复成功；extras 是顺带从回收站里一起找回来的父级，moved 是换了格子的物品数
   { ok:false, reason:'gone' } —— 记录已经不在了
   { ok:false, reason:'need-box', count } —— 物品原来的格子彻底没了，需要另选一个格子（传 fallbackBoxId 再调一次）
   { ok:false, reason:'parent-gone', missing:'photo'|'area' } —— 格子/照片的上层被彻底删掉，找不回了 */
export async function restoreTrash(id, opts = {}) {
  const row = await db.get('trashData', id);
  if (!row || !row.snap) return { ok: false, reason: 'gone' };
  const snap = row.snap;
  const ctx = { own: snap, skip: new Set([id]), extra: [] };

  const needMove = [];
  for (const it of snap.items || []) {
    if (!it) continue;
    if (!(await boxResolvable(it.boxId, ctx))) needMove.push(it);
  }
  const boxesBroken = [];
  for (const b of snap.boxes || []) {
    if (b && !(await boxResolvable(b.id, ctx))) boxesBroken.push(b);
  }
  const photosBroken = [];
  for (const p of snap.photos || []) {
    if (p && !(await photoResolvable(p.id, ctx))) photosBroken.push(p);
  }

  // 格子 / 照片缺上层（照片或储物区）：没法换归属，只能明确告诉用户找不回
  if (photosBroken.length) return { ok: false, reason: 'parent-gone', missing: 'area' };
  if (boxesBroken.length) {
    const b = boxesBroken[0];
    const hasPhoto = (await db.get('photos', b.photoId)) || snapHas(snap, 'photos', b.photoId);
    return { ok: false, reason: 'parent-gone', missing: hasPhoto ? 'area' : 'photo' };
  }

  const fallback = opts.fallbackBoxId ? await db.get('boxes', opts.fallbackBoxId) : null;
  let moved = 0;
  if (needMove.length) {
    if (!fallback) return { ok: false, reason: 'need-box', count: needMove.length };
    for (const it of needMove) {
      it.boxId = fallback.id;
      it.areaId = fallback.areaId;
      it.updatedAt = Date.now();
      moved++;
    }
  }

  // 先写回从回收站补到的父级记录，再写回本条；全部写完再把用掉的回收站记录清掉
  for (const t of ctx.extra) await putSnap(t.snap);
  await putSnap(snap);
  await removeTrash(id);
  for (const t of ctx.extra) await removeTrash(t.id);
  return { ok: true, extras: ctx.extra.map((t) => t.label || trashKindLabel(t.snap)), moved };
}

export async function removeTrash(id) {
  await db.tx(['trash', 'trashData'], (st) => {
    st.trashData.delete(id);
    st.trash.delete(id);
  });
}

export async function clearTrash() {
  await db.tx(['trash', 'trashData'], (st) => {
    st.trash.clear();
    st.trashData.clear();
  });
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
  const rows = [];
  (photos || []).forEach((p, i) => rows.push(photoRow(area.id, p, i, now)));
  // 储物区和照片放在同一个事务里：照片写失败就一起回滚，不会留下没有照片的空储物区
  await db.tx(['areas', 'photos'], (st) => {
    st.areas.put(area);
    for (const row of rows) st.photos.put(row);
  });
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
  // 返回被删掉的快照（调用方用于「撤销」），同时进「最近删除」保留 7 天
  const snap = { areas: area ? [area] : [], photos, boxes, items };
  await commitDelete('area', `储物区「${area ? area.name : '未命名'}」`, snap, [
    { store: 'items', keys: items.map((x) => x.id) },
    { store: 'boxes', keys: boxes.map((x) => x.id) },
    { store: 'photos', keys: photos.map((x) => x.id) },
    { store: 'areas', keys: [areaId] },
  ]);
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
  const snap = { areas: [], photos: photo ? [photo] : [], boxes, items };
  const dels = [
    { store: 'items', keys: items.map((x) => x.id) },
    { store: 'boxes', keys: boxes.map((x) => x.id) },
    { store: 'photos', keys: [photoId] },
  ];
  if (photo) {
    await commitDelete('photo', `照片「${photo.caption || ''}」`, snap, dels, [photo.areaId]);
  } else {
    await db.tx(['items', 'boxes', 'photos'], (st) => {
      for (const d of dels) for (const k of d.keys) st[d.store].delete(k);
    });
    invalidateData();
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
  const snap = { boxes: [box], items };
  await commitDelete('box', `格子「${box.name}」`, snap, [
    { store: 'items', keys: items.map((x) => x.id) },
    { store: 'boxes', keys: [boxId] },
  ], [box.areaId]);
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
  const snap = { items: [it] };
  await commitDelete('item', `「${it.name}」`, snap, [{ store: 'items', keys: [itemId] }], [it.areaId]);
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
  const snap = { items: list };
  const label = list.length === 1 ? `「${list[0].name}」` : `${list.length} 件东西`;
  await commitDelete('items', label, snap, [{ store: 'items', keys: list.map((x) => x.id) }], list.map((x) => x.areaId));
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

/* ---------- 旧照片瘦身：把重压后的图片写回 ----------
   只换图片数据、不动 updatedAt（避免整理旧照片把搜索/列表的「最近更新」顺序打乱） */
export async function updatePhotoImage(photoId, { blob, thumb, width, height }) {
  const p = await db.get('photos', photoId);
  if (!p) return false;
  if (blob) p.blob = blob;
  if (thumb) p.thumb = thumb;
  if (width) p.width = width;
  if (height) p.height = height;
  await db.put('photos', p);
  invalidateData();
  return true;
}

export async function updateItemPhotoImage(itemId, photoId, { blob, thumb, width, height }) {
  const it = await db.get('items', itemId);
  if (!it || !Array.isArray(it.photos)) return false;
  const ph = it.photos.find((x) => x && x.id === photoId);
  if (!ph) return false;
  if (blob) ph.blob = blob;
  if (thumb) ph.thumb = thumb;
  if (width) ph.width = width;
  if (height) ph.height = height;
  await db.put('items', it);
  invalidateData();
  return true;
}

/* ---------- 借出：总览页的一键归还 / 撤销 ---------- */
/* 把某件东西最后一条未归还的借出记录标成「已还」；返回 { loanId, who }，没有在借返回 null */
export async function returnLoan(itemId) {
  const it = await db.get('items', itemId);
  if (!it || !Array.isArray(it.loans)) return null;
  for (let i = it.loans.length - 1; i >= 0; i--) {
    const l = it.loans[i];
    if (l && l.who && !l.backAt) {
      l.backAt = Date.now();
      it.holder = holderFromLoans(it.loans);
      await db.put('items', it);
      invalidateData();
      return { loanId: l.id || null, who: l.who };
    }
  }
  return null;
}

/* 撤销「已归还」：把对应借出记录的归还时间清掉 */
export async function undoReturnLoan(itemId, loanId) {
  const it = await db.get('items', itemId);
  if (!it || !Array.isArray(it.loans)) return false;
  let hit = null;
  if (loanId) hit = it.loans.find((l) => l && (l.id === loanId));
  if (!hit) {
    // 没有 id 的老记录：挑最近一次归还的那条（backAt 最大），而不是数组里靠后的那条
    let best = 0;
    for (const l of it.loans) {
      if (l && l.who && l.backAt && Number(l.backAt) >= best) { best = Number(l.backAt); hit = l; }
    }
  }
  if (!hit) return false;
  hit.backAt = null;
  it.holder = holderFromLoans(it.loans);
  await db.put('items', it);
  invalidateData();
  return true;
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

/* 写入前估算剩余空间够不够：浏览器不给配额信息时按「够」处理，不拦正常使用 */
export async function checkSpace(needBytes) {
  const need = Math.max(0, Math.ceil(Number(needBytes) || 0));
  const { usage, quota } = await storageEstimate();
  const free = quota > 0 ? Math.max(0, quota - usage) : 0;
  return { ok: !quota || !need || free >= need, need, free, usage, quota };
}
