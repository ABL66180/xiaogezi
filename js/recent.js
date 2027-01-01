// 搜索历史（最近搜过）：只记「确定要搜」的词，最多 8 条；放在 localStorage（同步读、不占数据库）
const KEY = 'xgzSearchHistory';
export const RECENT_MAX = 8;

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr.map((x) => String(x)).filter(Boolean).slice(0, RECENT_MAX);
  } catch (e) {
    return [];
  }
}

export function loadRecent() {
  return read();
}

/* 记一条：去重、最新在前、最多 8 条、截 24 字；返回更新后的列表 */
export function pushRecent(q) {
  const w = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!w) return read();
  const list = read().filter((x) => x !== w);
  list.unshift(w);
  const out = list.slice(0, RECENT_MAX);
  try { localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) { /* 存不了就算了 */ }
  return out;
}

export function clearRecent() {
  try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  return [];
}
