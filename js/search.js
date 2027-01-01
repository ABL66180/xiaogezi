// 名称检索：直接包含 + 拼音首字母（cd → 充电器）+ 全拼（chongdian → 充电器）
import { PINYIN_TABLE } from './pinyin-data.js';

const PY = new Map();
for (const seg of PINYIN_TABLE.split('|')) {
  if (seg.length > 1) PY.set(seg[0], seg.slice(1));
}

/* 名称检索索引按名字缓存：每敲一个字都要把全部东西重新算一遍拼音，缓存后只算一次 */
const IDX_CACHE = new Map();
const IDX_MAX = 5000;

function buildIndex(name) {
  const chars = Array.from(String(name || ''));
  const lowArr = [];
  const fullArr = [];
  const iniArr = [];
  const spans = [];
  let full = '';
  let ini = '';
  for (const ch of chars) {
    let py = PY.get(ch);
    if (!py) py = /[a-z0-9]/i.test(ch) ? ch.toLowerCase() : '';
    const low = ch.toLowerCase();
    lowArr.push(low);
    fullArr.push(py);
    iniArr.push(py ? py[0] : '');
    const fs = full.length;
    full += py;
    const is = ini.length;
    ini += py ? py[0] : '';
    spans.push({ fs, fe: full.length, is, ie: ini.length, cl: low.length });
  }
  // 原文字符在 low 串里的累计偏移
  const cum = [0];
  for (const l of lowArr) cum.push(cum[cum.length - 1] + l.length);
  return { chars, low: lowArr.join(''), full, ini, spans, cum };
}

function mapPlain(cum, pos, len) {
  let s = -1, e = -1;
  for (let i = 0; i < cum.length - 1; i++) {
    if (s < 0 && cum[i + 1] > pos) s = i;
    if (s >= 0 && cum[i + 1] >= pos + len) { e = i; break; }
  }
  if (s < 0) s = 0;
  if (e < 0) e = cum.length - 2;
  return [s, e];
}

function mapPy(spans, key, pos, len, isIni) {
  const a = isIni ? 'is' : 'fs';
  const b = isIni ? 'ie' : 'fe';
  let s = -1, e = -1;
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    if (sp[b] <= sp[a]) continue;
    if (s < 0 && sp[a] <= pos && pos < sp[b]) s = i;
    if (s >= 0 && sp[a] < pos + len && pos + len <= sp[b]) { e = i; break; }
  }
  if (s < 0) s = 0;
  if (e < 0) e = s;
  return [s, e];
}

function indexOf(name) {
  let idx = IDX_CACHE.get(name);
  if (!idx) {
    if (IDX_CACHE.size >= IDX_MAX) IDX_CACHE.clear();
    idx = buildIndex(name);
    IDX_CACHE.set(name, idx);
  }
  return idx;
}

/*
 * 返回 null（不匹配）或 { score, hi: [[s,e], ...] }（hi 是命中的字符下标区间）
 */
export function scoreName(name, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return null;
  const nameStr = String(name || '');
  const idx = indexOf(nameStr);
  let best = null;
  const consider = (score, hi) => {
    if (score == null) return;
    if (!best || score > best.score) best = { score, hi };
  };

  // 1) 原文直接包含（优先级最高）
  const dpos = idx.low.indexOf(q);
  if (dpos >= 0) {
    const [s, e] = mapPlain(idx.cum, dpos, q.length);
    consider(120 - Math.min(dpos, 50), [[s, e]]);
  }

  // 2) 拼音首字母
  if (idx.ini) {
    const ipos = idx.ini.indexOf(q);
    if (ipos >= 0) {
      const [s, e] = mapPy(idx.spans, 'ini', ipos, q.length, true);
      consider(ipos === 0 ? 100 : 88 - Math.min(ipos, 40), [[s, e]]);
    }
  }

  // 3) 全拼
  if (idx.full) {
    const fpos = idx.full.indexOf(q);
    if (fpos >= 0) {
      const [s, e] = mapPy(idx.spans, 'full', fpos, q.length, false);
      consider(fpos === 0 ? 96 : 80 - Math.min(fpos, 40), [[s, e]]);
    }
  }

  return best;
}

/* 把名称按命中区间包上 <mark>（返回 HTML，调用方需先对名称做 esc） */
export function markName(name, hi, escFn) {
  const chars = Array.from(String(name || ''));
  if (!hi || !hi.length) return escFn(name);
  const mark = new Array(chars.length).fill(false);
  for (const [s, e] of hi) {
    for (let i = s; i <= e && i < chars.length; i++) mark[i] = true;
  }
  let out = '';
  let open = false;
  for (let i = 0; i < chars.length; i++) {
    if (mark[i] && !open) { out += '<mark>'; open = true; }
    if (!mark[i] && open) { out += '</mark>'; open = false; }
    out += escFn(chars[i]);
  }
  if (open) out += '</mark>';
  return out;
}
