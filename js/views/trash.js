// 最近删除：删掉的储物区 / 格子 / 东西保留 7 天（最多 30 条），可以恢复，也可以彻底删掉
import { listTrash, restoreTrash, removeTrash, clearTrash, purgeTrash, allData, TRASH_DAYS } from '../repo.js';
import { pickTargetBox } from '../bulk.js';
import { esc, stamp, fmtBytes, failTip } from '../util.js';
import { icon, toast, confirmSheet, busy } from '../ui.js';

const KIND_ICON = { area: 'box', box: 'box', photo: 'image', item: 'tag', items: 'tag' };

export async function render(ctx) {
  await purgeTrash();
  const list = await listTrash();

  const rows = list.map((t) => {
    const c = t.counts || {};
    const bits = [];
    if (c.areas) bits.push(`${c.areas} 个储物区`);
    if (c.boxes) bits.push(`${c.boxes} 个格子`);
    if (c.items) bits.push(`${c.items} 件东西`);
    if (c.photos) bits.push(`${c.photos} 张照片`);
    if (c.bytes) bits.push(fmtBytes(c.bytes));
    const leftDays = Math.max(1, Math.ceil((TRASH_DAYS * 864e5 - (Date.now() - (t.at || 0))) / 864e5));
    return `<div class="trash-item" data-trash="${esc(t.id)}">
      <span class="trash-ico">${icon(KIND_ICON[t.kind] || 'trash', '')}</span>
      <span class="trash-main">
        <b>${esc(t.label || '已删除')}</b>
        <small>${esc(stamp(new Date(t.at || Date.now())).full)} · ${esc(bits.join(' · '))}</small>
        <small class="trash-left">还能找回 ${leftDays} 天</small>
      </span>
      <span class="trash-acts">
        <button class="btn sm yellow" type="button" data-restore="${esc(t.id)}">${icon('import', '')}恢复</button>
        <button class="btn sm ghost trash-x" type="button" data-gone="${esc(t.id)}" aria-label="彻底删掉">${icon('x', '')}</button>
      </span>
    </div>`;
  }).join('');

  const totalBytes = list.reduce((s, x) => s + ((x.counts && x.counts.bytes) || 0), 0);

  const html = `
  <section class="page s-trash">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>最近删除</h2><small>保留 ${TRASH_DAYS} 天 · 最多 30 条</small></div>
      ${list.length ? '<button class="top-txt" type="button" data-clear-all>清空</button>' : '<span class="top-spacer"></span>'}
    </header>

    ${list.length
      ? `<div class="trash-note">删掉的储物区、格子、东西会先放在这里，点「恢复」就放回原来的位置；超过 ${TRASH_DAYS} 天会自动清掉。</div>
         <div class="trash-list" id="trashList">${rows}</div>
         <div class="me-foot">共 ${list.length} 项 · 约 ${fmtBytes(totalBytes)}；彻底删掉或者清空后找不回来</div>`
      : `<div class="empty-box" style="margin-top:40px">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>这里空空的</b>
          <small>删掉的储物区、格子、东西会先在这里放 ${TRASH_DAYS} 天，发现删错了随时能找回。</small>
          <a class="btn coral" href="#/me">回「我的」</a>
        </div>`}
  </section>`;

  return {
    html,
    title: '最近删除',
    mount(root) {
      // 绑在本次渲染的页面节上，不能绑在常驻的 #app 上（否则反复进出会叠加监听、重复触发）
      const page = root.querySelector('.s-trash');
      if (!page) return;
      page.addEventListener('click', async (e) => {
        const t = e.target;
        const rs = t.closest('[data-restore]');
        if (rs) {
          if (rs.disabled) return;
          rs.disabled = true;
          const tid = rs.dataset.restore;
          const recovered = (r, targetName) => {
            ctx.refresh();
            if (r.extras && r.extras.length) toast(`找回来了，连同${r.extras.join('、')}一起`, 'ok', { duration: 3200 });
            else if (r.moved && targetName) toast(`找回来了，放进「${targetName}」了`, 'ok', { duration: 3000 });
            else toast('找回来了，回原来的位置看看', 'ok');
          };
          try {
            let done = busy('正在恢复…');
            let r;
            try { r = await restoreTrash(tid); } finally { done(); }
            if (r && r.ok) { recovered(r); return; }
            if (!r || r.reason === 'gone') { toast('这条记录已经不在了'); ctx.refresh(); return; }
            if (r.reason === 'parent-gone') {
              toast(r.missing === 'photo' ? '原来的照片已经被彻底删掉了，这条找不回来了' : '原来的储物区已经彻底删掉了，这条找不回来了', '', { duration: 3200 });
              rs.disabled = false;
              return;
            }
            if (r.reason === 'need-box') {
              // 原来的格子彻底没了：让用户选一个现有的格子把东西放回去
              const data = await allData();
              if (!data.boxes.length) {
                toast('现在一个格子都没有，先去储物区画个格子再来找回', '', { duration: 3200 });
                rs.disabled = false;
                return;
              }
              const targetId = await pickTargetBox(data, {
                title: `把 ${r.count} 件东西放回哪一格`,
                desc: '原来的格子已经被彻底删掉了，选一个格子把找回来的东西放进去。',
              });
              if (!targetId) { rs.disabled = false; return; }
              const target = data.boxes.find((b) => b.id === targetId);
              done = busy('正在恢复…');
              try { r = await restoreTrash(tid, { fallbackBoxId: targetId }); } finally { done(); }
              if (r && r.ok) { recovered(r, target ? target.name : ''); return; }
              toast('没恢复成，再试一次');
              ctx.refresh();
              return;
            }
            toast('没恢复成，再试一次');
            rs.disabled = false;
          } catch (err) {
            console.error(err);
            toast(failTip(err, '没恢复成，再试一次'));
            rs.disabled = false;
          }
          return;
        }
        const gone = t.closest('[data-gone]');
        if (gone) {
          const yes = await confirmSheet({ title: '彻底删掉这一条？', message: '彻底删掉后找不回来了，里面的照片也会一起清掉。', okText: '彻底删掉', danger: true });
          if (!yes) return;
          try { await removeTrash(gone.dataset.gone); ctx.refresh(); toast('已经彻底删掉了'); } catch (err) { console.error(err); toast(failTip(err, '没删成，再试一次')); }
          return;
        }
        if (t.closest('[data-clear-all]')) {
          const yes = await confirmSheet({ title: '清空最近删除？', message: '里面的东西会立刻彻底删掉，找不回来了；现在手机里的数据不受影响。', okText: '全部清空', danger: true });
          if (!yes) return;
          try { await clearTrash(); ctx.refresh(); toast('最近删除已清空', 'ok'); } catch (err) { console.error(err); toast(failTip(err, '没清成，再试一次')); }
          return;
        }
        if (t.closest('[data-back]')) ctx.back('#/me');
      });
    },
    cleanup() {},
  };
}
