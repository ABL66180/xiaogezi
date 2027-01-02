// 到期条目的数据整理与 HTML 渲染（首页固定「到期表」与 #/expire 页共用）
import { esc } from './util.js';
import { icon } from './ui.js';
import { EXPIRE_SOON_DAYS } from './remind.js';

export const parseYmd = (str) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
  return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null;
};

export const expireCls = (days) => (days < 0 ? 'expired' : days <= EXPIRE_SOON_DAYS ? 'soon' : 'later');

/* 给每一行补上位置文字：储物区 › 照片 › 格子 */
export function attachExpireLoc(rows, data) {
  const boxMap = new Map(data.boxes.map((b) => [b.id, b]));
  const photoMap = new Map(data.photos.map((p) => [p.id, p]));
  const areaMap = new Map(data.areas.map((a) => [a.id, a]));
  for (const r of rows) {
    const box = boxMap.get(r.item.boxId) || null;
    const photo = box ? photoMap.get(box.photoId) || null : null;
    const area = box ? areaMap.get(box.areaId) || null : null;
    r.loc = area && photo && box ? `${area.name} › ${photo.caption || '照片'} › ${box.name}` : '';
  }
  return rows;
}

export function expireRowHTML(r) {
  const cls = expireCls(r.days);
  const tag = r.days < 0 ? `已过期 ${-r.days} 天` : r.days === 0 ? '今天到期' : `还有 ${r.days} 天`;
  const ymd = parseYmd(r.date) || { mo: 0, d: 0 };
  return `<a class="expire-row" href="#/item/${esc(r.item.id)}">
      <span class="expire-day ${cls}"><b>${ymd.mo}月</b><i>${ymd.d}</i></span>
      <span class="trash-main">
        <b>${esc(r.item.name)}</b>
        <small>${esc(r.loc || '原来的格子已经不在了')}</small>
      </span>
      <span class="expire-tag ${cls}">${tag}</span>
      ${icon('chev', 'expire-go')}
    </a>`;
}
