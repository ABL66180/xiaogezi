// 到期、借出与补货提醒（纯函数）：首页「该留意」、借出总览与物品页共用
export const EXPIRE_SOON_DAYS = 30;
export const LOAN_SOON_DAYS = 30; // 借出去超过这么多天还没还，就在首页提醒一下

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

/* 当前还没归还的借出记录（多条未归还时取最后一条，与 repo.holderFromLoans 的规则一致） */
export function openLoanOf(it) {
  const loans = it && Array.isArray(it.loans) ? it.loans : [];
  for (let i = loans.length - 1; i >= 0; i--) {
    const l = loans[i];
    if (l && l.who && !l.backAt) return l;
  }
  return null;
}

/* 借出天数：今天借出算 0 天 */
export function loanDays(l, now = Date.now()) {
  const t = Number(l && l.outAt) || 0;
  if (!t) return 0;
  return Math.max(0, Math.floor((now - t) / 864e5));
}

/* 某件东西当前需要留意的事项：过期/临期、借出太久未还、低库存/用完 */
export function itemAlerts(it) {
  const out = [];
  if (!it) return out;
  const d = daysUntil(it.expire);
  if (d != null && d <= EXPIRE_SOON_DAYS) {
    if (d < 0) out.push({ kind: 'expired', days: d, label: `已过期 ${-d} 天` });
    else if (d === 0) out.push({ kind: 'expiring', days: 0, label: '今天到期' });
    else out.push({ kind: 'expiring', days: d, label: `还有 ${d} 天到期` });
  }
  const open = openLoanOf(it);
  if (open) {
    const ld = loanDays(open);
    if (ld >= LOAN_SOON_DAYS) out.push({ kind: 'loan', days: ld, label: `借给 ${String(open.who).slice(0, 16)} ${ld} 天了` });
  }
  const qty = Number(it.qty) || 0;
  const lowN = it.low == null || it.low === '' ? null : Number(it.low);
  const low = lowN != null && Number.isFinite(lowN) ? lowN : null;
  if (qty <= 0) out.push({ kind: 'low', label: '已经用完了' });
  else if (low != null && qty <= low) out.push({ kind: 'low', label: `只剩 ${qty}${it.unit || '个'}` });
  return out;
}

/* 汇总全屋提醒：过期的排最前，其次快到期，再是借出太久没还，最后低库存/用完 */
export function collectAlerts(items) {
  const out = [];
  for (const it of items || []) {
    for (const a of itemAlerts(it)) out.push({ item: it, ...a });
  }
  const rank = (a) => (a.kind === 'expired' ? 0 : a.kind === 'expiring' ? 1 : a.kind === 'loan' ? 2 : 3);
  out.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    // 借出太久：借得最久的排前面；过期/临期：越紧急越靠前
    if (a.kind === 'loan') {
      const byDays = (b.days || 0) - (a.days || 0);
      if (byDays) return byDays;
    } else {
      const byDays = (a.days ?? 9999) - (b.days ?? 9999);
      if (byDays) return byDays;
    }
    return String(a.item.name || '').localeCompare(String(b.item.name || ''), 'zh');
  });
  return out;
}

/* 到期表：所有填了有效到期日的物品，按到期时间从近到远排（逾期最久的排最前） */
export function expireList(items) {
  const rows = [];
  for (const it of items || []) {
    const d = daysUntil(it && it.expire);
    if (d == null) continue;
    rows.push({ item: it, days: d, date: String(it.expire) });
  }
  rows.sort((a, b) => a.days - b.days || String(a.item.name || '').localeCompare(String(b.item.name || ''), 'zh'));
  const counts = { total: rows.length, expired: 0, soon: 0, later: 0 };
  for (const r of rows) {
    if (r.days < 0) counts.expired++;
    else if (r.days <= EXPIRE_SOON_DAYS) counts.soon++;
    else counts.later++;
  }
  return { rows, counts };
}
