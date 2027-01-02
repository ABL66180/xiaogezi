// 备份与恢复：导出整份备份、导入备份 / 接收别人的分享包
import { allData, stats, checkSpace } from '../repo.js';
import { getMeta, setMeta } from '../db.js';
import {
  buildBackup, inspectBackup, importBackup, downloadBlob, shareBlob, pickZipFile,
  getPreImport, clearPreImport, restorePreImport, savePreImport,
} from '../backup.js';
import { exportInventory } from '../inventory.js';
import { stamp, fmtBytes, esc, failTip } from '../util.js';
import { icon, busy, toast, openSheet, closeSheet, confirmSheet } from '../ui.js';

function chooseImportMode({ nA, nP, nB, nI, existing }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    openSheet({
      title: '导入这个文件',
      body: `<p class="sheet-desc">里面有 <b>${nA}</b> 个储物区、<b>${nP}</b> 张照片、<b>${nB}</b> 个格子、<b>${nI}</b> 件东西。</p>
        <p class="sheet-desc">${existing ? `这台手机里已经有 ${existing} 个储物区了，选一种导入方式：` : '这台手机里还没有储物区，直接导进来就行。'}</p>
        ${existing ? '<p class="sheet-desc">选「覆盖」时会先把当前数据自动备份一份，导错了还能一键恢复。</p>' : ''}
        <div class="sheet-actions stack">
          <button class="btn yellow" type="button" data-m="merge">${existing ? '合并进来（保留现有的，新增一份）' : '导入'}</button>
          ${existing ? '<button class="btn danger" type="button" data-m="overwrite">覆盖：先清空这台手机上的数据，再导入</button>' : ''}
          <button class="btn ghost" type="button" data-m="cancel">取消</button>
        </div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => finish(b.dataset.m === 'cancel' ? null : b.dataset.m)));
      },
      onClose() { if (!done) { done = true; resolve(null); } },
    });
  });
}

export async function render(ctx) {
  const s0 = await allData();
  const existing = s0.areas.length;

  async function runImport() {
    const file = await pickZipFile();
    if (!file) return;
    let info;
    const check = busy('正在检查文件…');
    try {
      info = await inspectBackup(file);
    } catch (e) {
      check();
      toast(e && e.message ? e.message : '这个文件打不开');
      return;
    }
    check();
    const j = info.json;
    // 里面一个储物区都没有：直接说清楚，不进入导入方式选择，更不会动现有数据
    if (!(j.areas || []).length) { toast('这个备份里没有储物区，没东西可以导入'); return; }
    const mode = await chooseImportMode({
      nA: (j.areas || []).length, nP: (j.photos || []).length, nB: (j.boxes || []).length, nI: (j.items || []).length,
      existing,
    });
    if (!mode) return;

    // 写入前做容量预检：覆盖导入还要额外留出一份「导入前保护备份」，空间不够先提醒
    let need = 0;
    try {
      const cur = await stats();
      need = Math.ceil(file.size * 1.05 + (mode === 'overwrite' ? cur.bytes * 1.1 : 0) + 128 * 1024);
    } catch (e) { need = 0; }
    const room = await checkSpace(need);
    if (!room.ok) {
      const goOn = await confirmSheet({
        title: '手机空间可能不够',
        message: `这次导入大约需要 ${fmtBytes(room.need)}，现在只剩约 ${fmtBytes(room.free)}。继续可能会中途失败；建议先到「我的」整理旧照片、清空「最近删除」，或把重要数据先导出备份。`,
        okText: '仍然导入', cancelText: '先不导了', danger: true,
      });
      if (!goOn) return;
    }

    const done = busy(mode === 'overwrite' ? '正在备份当前数据并导入…' : '正在导入…');
    try {
      // 覆盖导入会清掉现有数据：动它之前先把当前数据整份存进「导入前保护备份」
      let pre = null;
      if (mode === 'overwrite' && existing > 0) pre = await savePreImport();
      const n = await importBackup(file, mode);
      done();
      if (mode === 'overwrite') { ctx.go('#/me', { replace: true }); } else { ctx.refresh(); }
      const msg = mode === 'overwrite' && existing > 0
        ? (pre
          ? `导入完成：${n.areas} 个储物区；导入前的数据已自动备份，可在「备份与恢复」里一键恢复`
          : `导入完成：${n.areas} 个储物区（导入前的保护备份没做成，可能空间不足）`)
        : `导入完成：${n.areas} 个储物区 · ${n.boxes} 个格子 · ${n.items} 件东西`;
      toast(msg, 'ok', { duration: 3600 });
    } catch (e) {
      done();
      console.error(e);
      toast('导入失败：' + (e && e.message ? e.message : '文件可能损坏了'));
    }
  }

  const last = await getMeta('lastBackup', null);
  const lastText = last ? `上次备份：${stamp(new Date(last)).full}` : '还没备份过';
  const native = window.__xgNative === true;
  const pre = await getPreImport();

  const html = `
  <section class="page s-backup">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>备份与恢复</h2><small>换手机、清缓存前记得导出</small></div>
      <span class="top-spacer"></span>
    </header>

    <div class="panel">
      <h3>${icon('download', '')}导出备份</h3>
      <p>把这台手机上的全部储物区、照片、格子、东西打成一个 zip 文件，存到手机的「下载」里，或者直接发给别人。</p>
      <p id="lastBackup" style="color:var(--ink);font-weight:700">${lastText}</p>
      <div class="sheet-btns" style="margin-top:10px">
        <button class="btn coral" type="button" data-act="export">${icon('download', '')}导出备份文件</button>
        <button class="btn" type="button" data-act="share-export">${icon('share', '')}分享给…</button>
      </div>
      ${native ? '<p class="native-note">安装包版点导出后会弹出系统的「保存到」窗口，选好文件夹（比如「下载」）再点保存，文件就在你选的那个文件夹里。</p>' : ''}
    </div>

    <div class="panel">
      <h3>${icon('import', '')}从备份恢复</h3>
      <p>选一个之前导出的备份文件（.zip）或者朋友发来的分享包，把里面的储物柜导进来。</p>
      <button class="btn yellow block" type="button" data-act="import">${icon('import', '')}选备份文件导入</button>
    </div>

    <div class="panel">
      <h3>${icon('tag', '')}导出文字清单</h3>
      <p>把全部储物区、格子、东西整理成一份 Markdown 文字清单（不含照片），适合打印、发给家人或留档。</p>
      <p style="font-weight:700;color:var(--ink)">它只是给人看的清单，不能用来恢复数据；换手机请用上面的备份 zip。</p>
      <button class="btn" type="button" data-act="list">${icon('download', '')}导出清单（.md）</button>
    </div>

    ${pre ? `<div class="panel preimport-panel" id="preImportPanel">
      <h3>${icon('sparkle', '')}导入前的保护备份</h3>
      <p>上次「覆盖导入」之前，自动把当时手机里的数据存了一份：${pre.counts.areas} 个储物区 · ${pre.counts.items} 件东西 · ${fmtBytes(pre.size)}。</p>
      <p style="color:var(--ink)">存于 ${esc(stamp(new Date(pre.at)).full)} · 恢复后会覆盖现在的数据，这份备份也会用掉</p>
      <div class="sheet-btns" style="margin-top:10px">
        <button class="btn coral" type="button" data-act="restore-pre">${icon('import', '')}恢复成导入前的数据</button>
        <button class="btn ghost" type="button" data-act="drop-pre">删掉这份备份</button>
      </div>
      <p class="native-note">它也算在手机存储占用里，确认不需要了可以删掉。</p>
    </div>` : ''}

    <div class="panel" style="background:var(--blue-soft)">
      <h3>${icon('sparkle', '')}小说明</h3>
      <p>备份文件只保存在你选择的位置（下载目录 / 分享给谁），全程不经过任何服务器。</p>
      <p>换了新手机：先装好小格子，再把备份文件发过去，在这里点「选备份文件导入」就能接上。</p>
    </div>
    <div class="me-foot">${existing ? `当前有 ${existing} 个储物区` : '现在还没有数据可以备份'}</div>
  </section>`;

  async function doExport(share) {
    const done = busy('正在打包备份…');
    try {
      const { blob, filename, counts } = await buildBackup();
      done();
      if (share) {
        const ok = await shareBlob(blob, filename, '小格子备份');
        if (!ok) {
          downloadBlob(blob, filename);
          toast('这个浏览器不能直接分享文件，已经存到下载目录');
        } else {
          toast('已打开分享面板', 'ok');
        }
      } else {
        downloadBlob(blob, filename);
        toast(`已导出：${counts.areas} 个储物区 · ${counts.items} 件东西`, 'ok');
      }
      await setMeta('lastBackup', Date.now());
      const el = document.getElementById('lastBackup');
      if (el) el.textContent = `上次备份：${stamp(new Date()).full}`;
    } catch (e) {
      done();
      console.error(e);
      toast('导出失败：' + (e && e.message ? e.message : '再试一次'));
    }
  }

  async function doList() {
    const done = busy('正在整理清单…');
    try {
      const { text, filename, counts } = await exportInventory();
      done();
      downloadBlob(new Blob([text], { type: 'text/markdown;charset=utf-8' }), filename);
      toast(`已导出文字清单：${counts.areas} 个储物区 · ${counts.items} 件东西`, 'ok');
    } catch (e) {
      done();
      console.error(e);
      toast('导出失败：' + (e && e.message ? e.message : '再试一次'));
    }
  }

  return {
    html,
    title: '备份与恢复',
    mount(root) {
      root.querySelector('[data-back]').addEventListener('click', () => ctx.back('#/me'));
      root.querySelector('[data-act="export"]').addEventListener('click', () => doExport(false));
      root.querySelector('[data-act="share-export"]').addEventListener('click', () => doExport(true));
      root.querySelector('[data-act="import"]').addEventListener('click', runImport);
      root.querySelector('[data-act="list"]').addEventListener('click', doList);
      const restorePre = root.querySelector('[data-act="restore-pre"]');
      if (restorePre) restorePre.addEventListener('click', async () => {
        const yes = await confirmSheet({
          title: '恢复成导入前的数据？',
          message: '现在手机里的储物区、照片和东西会被这份备份替换掉，恢复后这份保护备份也会用掉。',
          okText: '恢复', danger: true,
        });
        if (!yes) return;
        const done = busy('正在恢复…');
        try {
          const n = await restorePreImport();
          done();
          ctx.refresh();
          toast(`已恢复成导入前的数据：${n.areas} 个储物区 · ${n.items} 件东西`, 'ok', { duration: 3000 });
        } catch (e) {
          done();
          console.error(e);
          toast('恢复失败：' + (e && e.message ? e.message : '再试一次'));
        }
      });
      const dropPre = root.querySelector('[data-act="drop-pre"]');
      if (dropPre) dropPre.addEventListener('click', async () => {
        const yes = await confirmSheet({
          title: '删掉这份保护备份？',
          message: '删掉后就没法再恢复到导入前的样子了；现在手机里的数据不受影响。',
          okText: '删掉', danger: true,
        });
        if (!yes) return;
        try { await clearPreImport(); ctx.refresh(); toast('已删掉这份保护备份', 'ok'); } catch (e) { console.error(e); toast(failTip(e, '没删成，再试一次')); }
      });
      if (ctx.query.get('receive') === '1') {
        try { history.replaceState(history.state || { xg: 1 }, '', '#/me/backup'); } catch (e) { /* ignore */ }
        setTimeout(() => { runImport(); }, 80);
      }
    },
    cleanup() {},
  };
}
