// 图片处理：按 EXIF 方向摆正 → 等比缩到长边 1600 → JPEG
const MAX_SIDE = 1600;
const QUALITY = 0.82;

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* 走 <img> 兜底 */ }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}

export async function compressImage(file) {
  if (!file) throw new Error('没有文件');
  const src = await decode(file);
  const sw = src.naturalWidth || src.width;
  const sh = src.naturalHeight || src.height;
  if (!sw || !sh) throw new Error('图片尺寸异常');
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  ctx.fillStyle = '#FFFDF8';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  if (typeof src.close === 'function') { try { src.close(); } catch (e) { /* ignore */ } }
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('压缩失败'))), 'image/jpeg', QUALITY);
  });
  return { blob, width: w, height: h };
}

/* 批量压缩：跳过读不出来的文件，最多取 limit 张 */
export async function compressFiles(files, { limit = 12 } = {}) {
  const out = [];
  let skipped = 0;
  for (const f of files) {
    if (out.length >= limit) break;
    if (f && f.type && !f.type.startsWith('image/')) { skipped++; continue; }
    try {
      out.push(await compressImage(f));
    } catch (e) {
      skipped++;
      console.warn('[img] 跳过无法读取的文件', f && f.name, e);
    }
  }
  return { photos: out, skipped };
}

export const IMAGE_LIMITS = { MAX_SIDE, QUALITY };
