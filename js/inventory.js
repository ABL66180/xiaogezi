// 导出文字清单：把全部储物区 → 照片 → 格子 → 东西整理成一份 Markdown，方便打印、发给家人或留档。
// 注意：它只是给人看的清单，不含照片、不能用来恢复数据；恢复数据请用「导出备份文件」的 zip。
import { allData } from './repo.js';
import { stamp } from './util.js';

function oneLine(s, max = 200) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/* 名字里如果有 Markdown 记号就转义掉，避免把清单排版搅乱（纯文本里看不见的反斜杠不算干扰） */
function md(s, max = 80) {
  return oneLine(s, max).replace(/([\\`*_{}[\]<>#|])/g, '\\$1');
}

function itemLine(it) {
  const bits = [`${md(it.name)} ×${Number(it.qty) || 0}${md(it.unit || '个')}`];
  if (it.category) bits.push(md(it.category));
  if (it.tags && it.tags.length) bits.push(it.tags.slice(0, 8).map((t) => `#${md(t, 12)}`).join(' '));
  if (it.expire) bits.push(`到期 ${it.expire}`);
  if (it.holder) bits.push(`借给 ${md(it.holder, 16)}`);
  if (it.low != null) bits.push(`剩 ${it.low} 提醒补货`);
  let line = `    - ${bits.join(' · ')}`;
  if (it.note) line += `\n      - 备注：${md(it.note, 200)}`;
  return line;
}

export async function exportInventory() {
  const data = await allData();
  const now = new Date();
  const st = stamp(now);
  const photosByArea = new Map();
  for (const p of data.photos) {
    if (!photosByArea.has(p.areaId)) photosByArea.set(p.areaId, []);
    photosByArea.get(p.areaId).push(p);
  }
  const boxesByPhoto = new Map();
  for (const b of data.boxes) {
    if (!boxesByPhoto.has(b.photoId)) boxesByPhoto.set(b.photoId, []);
    boxesByPhoto.get(b.photoId).push(b);
  }
  const itemsByBox = new Map();
  for (const it of data.items) {
    if (!itemsByBox.has(it.boxId)) itemsByBox.set(it.boxId, []);
    itemsByBox.get(it.boxId).push(it);
  }

  const lines = [];
  lines.push('# 小格子清单');
  lines.push('');
  lines.push(`导出于 ${st.full} · 储物区 ${data.areas.length} 个 · 照片 ${data.photos.length} 张 · 格子 ${data.boxes.length} 个 · 东西 ${data.items.length} 件`);
  lines.push('');
  lines.push('> 这份是给人看的文字清单（不含照片），不能用来恢复数据；换手机请用「备份与恢复」里导出的备份 zip。');

  for (const a of data.areas) {
    const photos = (photosByArea.get(a.id) || []).slice().sort((x, y) => (x.sort || 0) - (y.sort || 0) || (x.createdAt || 0) - (y.createdAt || 0));
    const boxes = data.boxes.filter((b) => b.areaId === a.id);
    const items = data.items.filter((it) => it.areaId === a.id);
    lines.push('');
    lines.push(`## ${md(a.name, 40)}`);
    lines.push('');
    lines.push(`共 ${photos.length} 张照片 · ${boxes.length} 个格子 · ${items.length} 件东西`);
    if (!photos.length) {
      lines.push('');
      lines.push('（还没有照片）');
      continue;
    }
    photos.forEach((p, pi) => {
      lines.push('');
      lines.push(`### 照片 ${pi + 1}：${md(p.caption || '照片', 24)}`);
      const bs = (boxesByPhoto.get(p.id) || []).slice().sort((x, y) => (x.sort || 0) - (y.sort || 0) || (x.createdAt || 0) - (y.createdAt || 0));
      if (!bs.length) {
        lines.push('');
        lines.push('（这张照片上还没有画格子）');
        return;
      }
      for (const b of bs) {
        const its = (itemsByBox.get(b.id) || []).slice().sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
        lines.push('');
        lines.push(`- **${md(b.name, 20)}**${its.length ? `（${its.length} 件）` : '（空）'}`);
        for (const it of its) lines.push(itemLine(it));
      }
    });
  }
  if (!data.areas.length) {
    lines.push('');
    lines.push('（现在还没有储物区）');
  }
  lines.push('');

  return {
    text: lines.join('\n'),
    filename: `小格子清单-${st.date}-${st.time}.md`,
    counts: { areas: data.areas.length, photos: data.photos.length, boxes: data.boxes.length, items: data.items.length },
  };
}
