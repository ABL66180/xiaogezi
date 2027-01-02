// 整理旧照片：把长边超过当前规格（储物区 1280 / 特写 1080）的旧照片重压、补 320px 缩略图
import { allData, stats, checkSpace } from '../repo.js';
import { slimCandidates, estimateSlim, slimOne } from '../slim.js';
import { savePreSlim, getPreSlim, clearPreSlim, restorePreSlim } from '../backup.js';
import { IMAGE_LIMITS } from '../img.js';
import { esc, stamp, fmtBytes, failTip } from '../util.js';
import { icon, busy, toast, confirmSheet } from '../ui.js';

export async function render(ctx) {
  let alive = true;
  const data = await allData();
  const cands = slimCandidates(data);
  const est = estimateSlim(cands);
  const pre = await getPreSlim();
  const kindBits = [];
  if (est.areaCount) kindBits.push(`储物区照片 ${est.areaCount} 张（长边超过 ${IMAGE_LIMITS.maxSide}）`);
  if (est.itemCount) kindBits.push(`物品特写 ${est.itemCount} 张（长边超过 ${IMAGE_LIMITS.itemMaxSide}）`);

  const prePanel = pre ? `<div class="panel preimport-panel" id="preSlimPanel">
      <h3>${icon('sparkle', '')}整理前的保护备份</h3>
      <p>上次整理旧照片前，自动把当时手机里的数据存了一份：${pre.counts.areas} 个储物区 · ${pre.counts.items} 件东西 · ${fmtBytes(pre.size)}。</p>
      <p style="color:var(--ink)">存于 ${esc(stamp(new Date(pre.at)).full)} · 恢复后会覆盖现在的数据，这份备份也会用掉</p>
      <div class="sheet-btns" style="margin-top:10px">
        <button class="btn coral" type="button" data-act="restore-pre">${icon('import', '')}恢复整理前的数据</button>
        <button class="btn ghost" type="button" data-act="drop-pre">删掉这份备份</button>
      </div>
      <p class="native-note">它也算在手机存储占用里，确认不需要了可以删掉。</p>
    </div>` : '';

  const planPanel = !cands.length
    ? `<div class="empty-box" style="margin-top:30px">
        <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
        <b>没有需要整理的旧照片</b>
        <small>储物区照片长边不超过 ${IMAGE_LIMITS.maxSide}、物品特写不超过 ${IMAGE_LIMITS.itemMaxSide} 就不用整理；新拍的照片已经是这个规格了。</small>
        <a class="btn coral" href="#/me">回「我的」</a>
      </div>`
    : `<div class="panel" id="slimPanel">
        <h3>${icon('image', '')}可整理 ${est.count} 张旧照片</h3>
        <p>${kindBits.join(' · ')}，现在共占约 ${fmtBytes(est.bytes)}，整理后大约能省 ${fmtBytes(est.save)}。</p>
        <p>只重压超过规格的旧照片，并补一张 320px 缩略图；新拍的照片和示例图都不会动。整理前会自动留一份保护备份，整理完不满意可以还原。</p>
        <div class="slim-progress" id="slimProgress" hidden>
          <div class="slim-bar"><i id="slimFill"></i></div>
          <div class="slim-ptext" id="slimPText" role="status"></div>
        </div>
        <div class="sheet-btns" style="margin-top:10px">
          <button class="btn coral" type="button" data-act="start" id="slimStart">${icon('sparkle', '')}开始整理</button>
          <button class="btn" type="button" data-act="stop" id="slimStop" hidden>停下</button>
        </div>
        <p class="native-note">整理时不要关掉页面；中途停下，已经整理好的会保留，剩下的以后还能再整理。</p>
      </div>`;

  const html = `
  <section class="page s-slim">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>整理旧照片</h2><small>把超过规格的旧照片压小，补上缩略图</small></div>
      <span class="top-spacer"></span>
    </header>
    ${prePanel}
    ${planPanel}
    <div class="me-foot">只处理长边超过规格的照片；整理前的保护备份可在上方恢复或删掉</div>
  </section>`;

  return {
    html,
    title: '整理旧照片',
    mount(root) {
      // 绑在本次渲染的页面节上，避免反复进出叠加监听
      const page = root.querySelector('.s-slim');
      if (!page) return;
      const prog = page.querySelector('#slimProgress');
      const fill = page.querySelector('#slimFill');
      const ptext = page.querySelector('#slimPText');
      const startBtn = page.querySelector('#slimStart');
      const stopBtn = page.querySelector('#slimStop');
      let running = false;
      let stopFlag = false;

      const setProg = (i, total, text) => {
        if (prog) prog.hidden = false;
        if (fill) fill.style.width = Math.round((i / Math.max(1, total)) * 100) + '%';
        if (ptext) ptext.textContent = text;
      };
      const resetBtns = () => {
        if (startBtn) startBtn.hidden = false;
        if (stopBtn) { stopBtn.hidden = true; stopBtn.disabled = false; }
        if (prog) prog.hidden = true;
      };

      const runStart = async () => {
        if (running || !cands.length) return;
        running = true;
        stopFlag = false;
        if (startBtn) startBtn.hidden = true;
        if (stopBtn) { stopBtn.hidden = false; stopBtn.disabled = false; }
        setProg(0, cands.length, '正在检查手机空间…');
        // 先让进度条画出来、按钮状态生效，再开始干重活
        await new Promise((r) => setTimeout(r, 40));
        // 整理前要先留一份保护备份，空间不够时先提醒，免得备份中途失败
        let need = 0;
        try { need = Math.ceil((await stats()).bytes * 1.1) + 256 * 1024; } catch (e) { need = 0; }
        const room = await checkSpace(need);
        if (!alive) return;
        if (!room.ok) {
          const goOn = await confirmSheet({
            title: '手机空间可能不够',
            message: `整理前要先留一份保护备份，大约需要 ${fmtBytes(room.need)}，现在只剩约 ${fmtBytes(room.free)}。继续可能会备份失败或整理到一半停下；可以先清空「最近删除」、删掉不要的照片，或先导出备份。`,
            okText: '仍然整理', cancelText: '先不整理了', danger: true,
          });
          if (!alive) return;
          if (!goOn) { running = false; resetBtns(); return; }
        }
        setProg(0, cands.length, '正在备份当前数据…');
        let pre = null;
        try { pre = await savePreSlim(); } catch (e) { pre = null; }
        if (!alive) return;
        if (!pre) {
          running = false;
          resetBtns();
          toast('整理前的备份没做成（手机空间可能不够），这次先不整理了', '', { duration: 3400 });
          return;
        }
        let doneN = 0;
        let skipped = 0;
        let saved = 0;
        for (let i = 0; i < cands.length; i++) {
          if (!alive || stopFlag) break;
          setProg(i, cands.length, `正在整理 ${i + 1} / ${cands.length}…`);
          await new Promise((r) => setTimeout(r, 0));
          try {
            const r = await slimOne(cands[i]);
            if (r && r.ok) { doneN++; saved += r.saved; } else skipped++;
          } catch (e) {
            skipped++;
            console.warn('[slim] 跳过一张', e);
          }
        }
        running = false;
        if (!alive) return;
        const bits = [];
        if (doneN) bits.push(`整理了 ${doneN} 张，省了 ${fmtBytes(saved)}`);
        if (skipped) bits.push(`${skipped} 张没省下、保持原样`);
        if (stopFlag) bits.push('已停下，剩下的以后还能再整理');
        if (!bits.length) bits.push('没有变化');
        toast(bits.join('，'), 'ok', { duration: 4600 });
        ctx.refresh();
      };

      page.addEventListener('click', async (e) => {
        const t = e.target;
        const act = t.closest('[data-act]');
        if (act) {
          const a = act.dataset.act;
          if (a === 'start') { runStart(); return; }
          if (a === 'stop') {
            if (!running) return;
            stopFlag = true;
            act.disabled = true;
            if (ptext) ptext.textContent = '等这一张整理完就停下…';
            return;
          }
          if (a === 'restore-pre') {
            if (running) { toast('正在整理，等它停下再恢复'); return; }
            const yes = await confirmSheet({
              title: '恢复成整理前的数据？',
              message: '现在手机里的储物区、照片和东西会被这份备份替换掉，恢复后这份保护备份也会用掉。',
              okText: '恢复', danger: true,
            });
            if (!yes) return;
            const close = busy('正在恢复…');
            try {
              const n = await restorePreSlim();
              close();
              ctx.refresh();
              toast(`已恢复成整理前的数据：${n.areas} 个储物区 · ${n.items} 件东西`, 'ok', { duration: 3000 });
            } catch (err) {
              close();
              console.error(err);
              toast('恢复失败：' + (err && err.message ? err.message : '再试一次'));
            }
            return;
          }
          if (a === 'drop-pre') {
            if (running) { toast('正在整理，等它停下再操作'); return; }
            const yes = await confirmSheet({
              title: '删掉这份保护备份？',
              message: '删掉后就没法再恢复到整理前的样子了；现在手机里的数据不受影响。',
              okText: '删掉', danger: true,
            });
            if (!yes) return;
            try { await clearPreSlim(); ctx.refresh(); toast('已删掉这份保护备份', 'ok'); } catch (err) { console.error(err); toast(failTip(err, '没删成，再试一次')); }
            return;
          }
        }
        if (t.closest('[data-back]')) {
          if (running) { toast('正在整理，等它停下再走～'); return; }
          ctx.back('#/me');
        }
      });
    },
    cleanup() { alive = false; },
  };
}
