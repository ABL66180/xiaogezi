// 图片处理：按 EXIF 方向摆正 → 等比缩到指定长边 → JPEG；同时生成列表/封面用的小缩略图
// 默认规格（v1.2 起）：储物区照片长边 1280、物品特写 1080、缩略图 320
export const IMAGE_LIMITS = {
  maxSide: 1280, // 储物区照片（兼容旧引用）
  quality: 0.78,
  itemMaxSide: 1080,
  itemQuality: 0.75,
  thumbMaxSide: 320,
  thumbQuality: 0.7,
};
const THUMB = { maxSide: IMAGE_LIMITS.thumbMaxSide, quality: IMAGE_LIMITS.thumbQuality };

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

function fit(sw, sh, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  return { w: Math.max(1, Math.round(sw * scale)), h: Math.max(1, Math.round(sh * scale)) };
}

function draw(src, w, h) {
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
  return canvas;
}

function toJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('压缩失败'))), 'image/jpeg', quality);
  });
}

export async function compressImage(file, opts = {}) {
  if (!file) throw new Error('没有文件');
  const maxSide = Math.max(320, Number(opts.maxSide) || IMAGE_LIMITS.maxSide);
  const quality = Math.min(0.95, Math.max(0.3, Number(opts.quality) || IMAGE_LIMITS.quality));
  const wantThumb = opts.thumb !== false;
  const src = await decode(file);
  try {
    const sw = src.naturalWidth || src.width;
    const sh = src.naturalHeight || src.height;
    if (!sw || !sh) throw new Error('图片尺寸异常');
    const { w, h } = fit(sw, sh, maxSide);
    const blob = await toJpeg(draw(src, w, h), quality);
    // 缩略图直接用原图再画一遍（比拿大图缩更清晰）；失败不影响主图保存
    let thumb = null;
    if (wantThumb) {
      try {
        const t = fit(sw, sh, THUMB.maxSide);
        thumb = await toJpeg(draw(src, t.w, t.h), THUMB.quality);
      } catch (e) { thumb = null; }
    }
    return { blob, width: w, height: h, thumb };
  } finally {
    if (typeof src.close === 'function') { try { src.close(); } catch (e) { /* ignore */ } }
  }
}

/* 批量压缩：跳过读不出来的文件，最多取 limit 张 */
export async function compressFiles(files, { limit = 12, maxSide, quality, thumb = true } = {}) {
  const out = [];
  let skipped = 0;
  for (const f of files) {
    if (out.length >= limit) break;
    if (f && f.type && !f.type.startsWith('image/')) { skipped++; continue; }
    try {
      out.push(await compressImage(f, { maxSide, quality, thumb }));
    } catch (e) {
      skipped++;
      console.warn('[img] 跳过无法读取的文件', f && f.name, e);
    }
  }
  return { photos: out, skipped };
}
