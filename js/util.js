// 通用小工具与配置常量

/* 版本号：APP_VERSION / APP_BUILD 显示在「关于」里；
   SW_VERSION 必须与 sw.js 里的 VERSION 保持一致，网页靠两者比对提示「有新版本」 */
export const APP_VERSION = '1.6';
export const APP_BUILD = '2027-01-02';
export const SW_VERSION = 'xgz-v10';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function uid(prefix = 'id') {
  let rnd = '';
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    rnd = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  } else if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const a = new Uint8Array(8); crypto.getRandomValues(a);
    rnd = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    rnd = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  }
  return `${prefix}_${rnd}`;
}

export function clamp(n, a, b) { return Math.min(b, Math.max(a, n)); }

export function fmtBytes(n) {
  if (!n || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function debounce(fn, ms = 120) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

export function pad2(n) { return String(n).padStart(2, '0'); }

/* 写库失败时的提示：配额不足等已有可行动中文说明的错误直接用原文，其余用兜底文案 */
export function failTip(e, fallback = '再试一次') {
  return e && e.quota && e.message ? e.message : fallback;
}

export function stamp(d = new Date()) {
  return {
    date: `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`,
    time: `${pad2(d.getHours())}${pad2(d.getMinutes())}`,
    cn: `${d.getMonth() + 1}月${d.getDate()}日`,
    full: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
  };
}

export const DEFAULT_CATEGORIES = ['衣物', '数码', '食品', '药品', '日用', '文具', '工具', '其他'];

export const BOX_COLORS = [
  { key: 'coral', name: '珊瑚', hex: '#FF8B76', rgb: '255,139,118' },
  { key: 'yellow', name: '奶黄', hex: '#FFD36B', rgb: '255,211,107' },
  { key: 'mint', name: '薄荷', hex: '#93E2C6', rgb: '147,226,198' },
  { key: 'blue', name: '天蓝', hex: '#9CD5F2', rgb: '156,213,242' },
  { key: 'lilac', name: '香芋', hex: '#C9B5F6', rgb: '201,181,246' },
  { key: 'pink', name: '樱粉', hex: '#FFC2D2', rgb: '255,194,210' },
];
export const BOX_COLOR_KEYS = BOX_COLORS.map((c) => c.key);

export function boxColor(key) {
  return BOX_COLORS.find((c) => c.key === key) || BOX_COLORS[1];
}

export const UNITS = ['个', '件', '瓶', '盒', '包', '本', '支', '张', '双', '条', '套', '卷', '把', '杯', '块', '根', '片', '节', '台', '只'];

const CAT_STYLES = {
  '衣物': { icon: 'sock', bg: '#FFE7ED' },
  '数码': { icon: 'plug', bg: '#FFF0C2' },
  '食品': { icon: 'food', bg: '#DDF6EC' },
  '药品': { icon: 'pill', bg: '#E0F1FB' },
  '日用': { icon: 'box32', bg: '#EEE7FD' },
  '文具': { icon: 'books', bg: '#FFE9D6' },
  '工具': { icon: 'wrench', bg: '#EDF3DC' },
  '其他': { icon: 'tag', bg: '#F3EDE3' },
};
const CAT_FALLBACK = [
  { icon: 'tag', bg: '#FFE7ED' }, { icon: 'food', bg: '#FFF0C2' }, { icon: 'box32', bg: '#DDF6EC' },
  { icon: 'books', bg: '#E0F1FB' }, { icon: 'pill', bg: '#EEE7FD' }, { icon: 'plug', bg: '#FFE9D6' },
];

export function catStyle(name) {
  if (CAT_STYLES[name]) return CAT_STYLES[name];
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return CAT_FALLBACK[h % CAT_FALLBACK.length];
}

export function safeName(s, max = 24) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}
