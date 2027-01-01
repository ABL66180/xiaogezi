// 首次启动：导入示例柜子（衣柜 / 冰箱 / 书桌），让用户一打开就能看懂怎么用
// 示例照片只存 ./seed/xxx.jpg 的引用（种子图随应用离线缓存），不把图片再复制一份进数据库
import { db, getMeta, setMeta } from './db.js';
import { invalidateData } from './repo.js';
import { uid, DEFAULT_CATEGORIES } from './util.js';

// 与 tools/gen_assets.py 的 SEED_OUT 保持一致
const SEED_W = 720;
const SEED_H = 540;
const SEED_FILE_RE = /^[a-z0-9-]+\.jpg$/;

export async function seedIfNeeded() {
  try {
    if (await getMeta('seeded', false)) return false;
    const res = await fetch('./seed/seed.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('seed.json ' + res.status);
    const spec = await res.json();

    const now = Date.now();
    const areas = [];
    const photos = [];
    const boxes = [];
    const items = [];
    let itemSeq = 0;
    for (let ai = 0; ai < spec.areas.length; ai++) {
      const sa = spec.areas[ai];
      const areaId = uid('a');
      areas.push({ id: areaId, name: sa.name, sort: ai + 1, createdAt: now - (10 - ai) * 60000, updatedAt: now - ai * 1000 });
      for (let pi = 0; pi < sa.photos.length; pi++) {
        const sp = sa.photos[pi];
        if (!SEED_FILE_RE.test(String(sp.file || ''))) continue;
        const photoId = uid('p');
        photos.push({
          id: photoId, areaId, caption: sp.caption || `照片 ${pi + 1}`, sort: pi + 1,
          createdAt: now - (10 - ai) * 60000 + pi, blob: null, thumb: null,
          src: './seed/' + sp.file, width: SEED_W, height: SEED_H,
        });
        sp.boxes.forEach((sb, bi) => {
          const boxId = uid('b');
          boxes.push({
            id: boxId, areaId, photoId, name: sb.name, color: sb.color,
            x: sb.x, y: sb.y, w: sb.w, h: sb.h, sort: bi + 1,
            createdAt: now - 500000 + ai * 10000 + pi * 1000 + bi * 10,
          });
          (sb.items || []).forEach((si) => {
            itemSeq++;
            items.push({
              id: uid('i'), areaId, boxId, name: si.name, category: si.category,
              note: si.note || '', qty: si.qty || 1, unit: si.unit || '个', tags: si.tags || [],
              photos: [], createdAt: now - itemSeq * 1000, updatedAt: now - itemSeq * 1000,
            });
          });
        });
      }
    }
    await db.putMany('areas', areas);
    await db.putMany('photos', photos);
    await db.putMany('boxes', boxes);
    await db.putMany('items', items);
    const cats = Array.isArray(spec.categories) && spec.categories.length ? spec.categories : DEFAULT_CATEGORIES;
    await setMeta('categories', Array.from(new Set([...cats, ...DEFAULT_CATEGORIES])));
    await setMeta('seeded', true);
    await setMeta('demo', true);
    await setMeta('lastBackup', null);
    invalidateData();
    return true;
  } catch (e) {
    console.warn('[seed] 示例数据没有导入成功，按空数据启动', e);
    try { await setMeta('seeded', true); } catch (err) { /* ignore */ }
    return false;
  }
}
