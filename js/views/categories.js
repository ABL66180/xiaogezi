// 分类管理：增删改分类，数量统计
import { allData, getCategories, saveCategories, renameCategory } from '../repo.js';
import { esc, failTip } from '../util.js';
import { icon, stickerFor, toast, confirmSheet, promptSheet, shake } from '../ui.js';

export async function render(ctx) {
  const data = await allData();
  const categories = await getCategories();
  const counts = new Map();
  for (const it of data.items) counts.set(it.category, (counts.get(it.category) || 0) + 1);

  function listHTML() {
    return categories.map((c, i) => `<div class="cat-row">
      ${stickerFor(c)}
      <b>${esc(c)}</b>
      <span class="cat-count">${counts.get(c) || 0} 件</span>
      <button class="mini-icon" type="button" data-rename="${i}" aria-label="给「${esc(c)}」改名">${icon('pencil', '')}</button>
      <button class="mini-icon" type="button" data-del="${i}" aria-label="删掉分类「${esc(c)}」">${icon('trash', '')}</button>
    </div>`).join('');
  }

  const html = `
  <section class="page s-cats">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>分类管理</h2><small>增删改分类，加东西时同步生效</small></div>
      <span class="top-spacer"></span>
    </header>

    <div class="add-row">
      <input class="input" id="newCat" type="text" maxlength="8" placeholder="新分类名字，比如：宠物用品" autocomplete="off" enterkeyhint="done">
      <button class="btn yellow" type="button" data-add>${icon('plus', '')}加上</button>
    </div>

    <div class="cat-list" id="catList">${listHTML()}</div>

    <p class="note-line">分类被东西用着的时候不能直接删：先把那些东西改成别的分类，再回来删。改分类名时，已经放好的东西会一起改成新名字。</p>
  </section>`;

  return {
    html,
    title: '分类管理',
    mount(root) {
      const listEl = root.querySelector('#catList');
      const input = root.querySelector('#newCat');

      const paint = () => { listEl.innerHTML = listHTML(); };
      const persist = async () => { await saveCategories(categories); };

      async function add() {
        const name = input.value.trim();
        if (!name) { shake(input); toast('先写个分类名字'); return; }
        if (categories.includes(name)) { toast('已经有这个分类啦'); input.select(); return; }
        categories.push(name);
        await persist();
        paint();
        input.value = '';
        input.focus();
        toast(`加上了「${name}」`, 'ok');
      }

      const safeAdd = () => { add().catch((err) => { console.error(err); toast(failTip(err, '没加上，再试一次')); }); };
      root.querySelector('[data-back]').addEventListener('click', () => ctx.back('#/me'));
      root.querySelector('[data-add]').addEventListener('click', safeAdd);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); safeAdd(); } });

      listEl.addEventListener('click', async (e) => {
        try {
        const ren = e.target.closest('[data-rename]');
        if (ren) {
          const i = Number(ren.dataset.rename);
          const old = categories[i];
          const name = await promptSheet({ title: '改分类名字', value: old, maxLength: 8, okText: '改好了', placeholder: '分类名字' });
          if (!name || name === old) return;
          if (categories.includes(name)) { toast('已经有同名分类了'); return; }
          categories[i] = name;
          await persist();
          const moved = await renameCategory(old, name);
          if (moved) {
            const had = counts.get(name) || 0;
            counts.delete(old);
            counts.set(name, had + moved);
          }
          paint();
          toast(moved ? `改好了，${moved} 件东西的分类也一起改了` : '改好了', 'ok');
          return;
        }
        const del = e.target.closest('[data-del]');
        if (del) {
          const i = Number(del.dataset.del);
          const name = categories[i];
          const used = counts.get(name) || 0;
          if (used > 0) { toast(`还有 ${used} 件东西用着「${name}」，先把它们改成别的分类吧`); return; }
          const yes = await confirmSheet({ title: `删掉「${name}」这个分类？`, message: '只是不再出现在分类选项里，不会动到任何东西。', okText: '删掉', danger: true });
          if (!yes) return;
          categories.splice(i, 1);
          if (!categories.length) categories.push('其他');
          await persist();
          paint();
          toast('删掉了');
        }
        } catch (err) {
          console.error(err);
          toast(failTip(err, '没改成，再试一次'));
        }
      });
    },
    cleanup() {},
  };
}
