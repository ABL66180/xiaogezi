// 到期与补货提醒（纯函数）：首页「该留意」与物品页共用
export const EXPIRE_SOON_DAYS = 30;

/* 距离 dateStr（YYYY-MM-DD）还有几天：今天为 0，已过期为负数，非法日期返回 null */
export function daysUntil(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const target = new Date(y, mo - 1, d);
  if (target.getFullYear() !== y || target.getMonth() !== mo - 1 || target.getDate() !== d) return null;
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - t0.getTime()) / 864e5);
}

/* 某件东西当前需要留意的事项：过期/临期 与 低库存/用完 */
export function itemAlerts(it) {
  const out = [];
  if (!it) return out;
  const d = daysUntil(it.expire);
  if (d != null && d <= EXPIRE_SOON_DAYS) {
    if (d < 0) out.push({ kind: 'expired', days: d, label: `已过期 ${-d} 天` });
    else if (d === 0) out.push({ kind: 'expiring', days: 0, label: '今天到期' });
    else out.push({ kind: 'expiring', days: d, label: `还有 ${d} 天到期` });
  }
  const qty = Number(it.qty) || 0;
  const lowN = it.low == null || it.low === '' ? null : Number(it.low);
  const low = lowN != null && Number.isFinite(lowN) ? lowN : null;
  if (qty <= 0) out.push({ kind: 'low', label: '已经用完了' });
  else if (low != null && qty <= low) out.push({ kind: 'low', label: `只剩 ${qty}${it.unit || '个'}` });
  return out;
}

/* 汇总全屋提醒：过期的排最前，其次快到期，再是低库存/用完 */
export function collectAlerts(items) {
  const out = [];
  for (const it of items || []) {
    for (const a of itemAlerts(it)) out.push({ item: it, ...a });
  }
  const rank = (a) => (a.kind === 'expired' ? 0 : a.kind === 'expiring' ? 1 : 2);
  out.sort((a, b) => rank(a) - rank(b)
    || (a.days ?? 9999) - (b.days ?? 9999)
    || String(a.item.name || '').localeCompare(String(b.item.name || ''), 'zh'));
  return out;
}
