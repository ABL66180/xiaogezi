// 整理旧照片：v1.1 存的老照片长边到 1600、也没有缩略图；这里把超过当前规格（储物区 1280 / 特写 1080）
// 的旧照片重压到现在的规格，并补一张 320px 缩略图。重压后没变小就保持原样，不动用户的照片。
import { IMAGE_LIMITS, compressImage } from './img.js';
import { db } from './db.js';
import { updatePhotoImage, updateItemPhotoImage } from './repo.js';

const AREA_SPEC = { maxSide: IMAGE_LIMITS.maxSide, quality: IMAGE_LIMITS.quality };
const ITEM_SPEC = { maxSide: IMAGE_LIMITS.itemMaxSide, quality: IMAGE_LIMITS.itemQuality };

const longest = (w, h) => Math.max(Number(w) || 0, Number(h) || 0);

function candOf(kind, ownerId, p, spec) {
  if (!p || !p.blob) return null;
  const bw = Number(p.width) || 0;
  const bh = Number(p.height) || 0;
  if (longest(bw, bh) <= spec.maxSide) return null;
  return {
    kind, ownerId, photoId: p.id, width: bw, height: bh,
    blobBytes: p.blob.size, thumbBytes: p.thumb ? p.thumb.size : 0,
    hasThumb: !!p.thumb, maxSide: spec.maxSide, quality: spec.quality,
  };
}

/* 列出能整理的照片：储物区照片长边 > 1280、物品特写长边 > 1080（只算有原图 blob 的；示例图外链不在此列） */
export function slimCandidates(data) {
  const out = [];
  for (const p of (data && data.photos) || []) {
    const c = candOf('area', p.areaId, p, AREA_SPEC);
    if (c) out.push(c);
  }
  for (const it of (data && data.items) || []) {
    for (const ph of it.photos || []) {
      const c = candOf('item', it.id, ph, ITEM_SPEC);
      if (c) out.push(c);
    }
  }
  return out;
}

/* 粗略预估：按像素缩小比例估主图体积（再打九折算质量从 0.82→0.78），补缩略图按 8KB 算 */
export function estimateSlim(cands) {
  let bytes = 0;
  let save = 0;
  let areaCount = 0;
  let itemCount = 0;
  for (const c of cands || []) {
    bytes += c.blobBytes + c.thumbBytes;
    if (c.kind === 'area') areaCount++; else itemCount++;
    const r = Math.min(1, c.maxSide / Math.max(1, longest(c.width, c.height)));
    const after = c.blobBytes * r * r * 0.9 + 8000;
    save += Math.max(0, c.blobBytes + c.thumbBytes - after);
  }
  return { count: (cands || []).length, areaCount, itemCount, bytes, save: Math.round(save) };
}

/* 整理一张：重新压缩 + 生成缩略图，写回数据库。返回 { ok, saved }；ok=false 表示没省下/失败，原图没动 */
export async function slimOne(c) {
  let blob = null;
  if (c.kind === 'area') {
    const p = await db.get('photos', c.photoId);
    if (!p || !p.blob) return { ok: false, saved: 0 };
    blob = p.blob;
  } else {
    const it = await db.get('items', c.ownerId);
    const ph = it && (it.photos || []).find((x) => x && x.id === c.photoId);
    if (!ph || !ph.blob) return { ok: false, saved: 0 };
    blob = ph.blob;
  }
  const oldBytes = blob.size + (c.thumbBytes || 0);
  const res = await compressImage(blob, { maxSide: c.maxSide, quality: c.quality, thumb: true });
  if (!res || !res.blob) return { ok: false, saved: 0 };
  const newBytes = res.blob.size + (res.thumb ? res.thumb.size : 0);
  if (newBytes >= oldBytes) return { ok: false, saved: 0 };
  const patch = { blob: res.blob, thumb: res.thumb || null, width: res.width, height: res.height };
  const done = c.kind === 'area'
    ? await updatePhotoImage(c.photoId, patch)
    : await updateItemPhotoImage(c.ownerId, c.photoId, patch);
  if (!done) return { ok: false, saved: 0 };
  return { ok: true, saved: oldBytes - newBytes };
}
