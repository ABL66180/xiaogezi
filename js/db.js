// IndexedDB 封装（原生，无依赖）
const DB_NAME = 'xiaogezi';
const DB_VER = 2; // v2：新增「最近删除」两个存储（trash 列表信息 / trashData 快照）
const STORES = ['areas', 'photos', 'boxes', 'items', 'meta', 'trash', 'trashData'];

const QUOTA_MSG = '手机存储空间不足，写不进去了。可以先到「我的 → 整理旧照片」压一压旧照片，或删掉不用的储物区、清空「最近删除」，再试一次；重要数据建议先导出备份。';

function isQuotaError(e) {
  if (!e) return false;
  const name = String(e.name || '');
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014;
}

/* 统一把存储异常整理成能看懂的说明：空间不足时给出可行动的中文提示，其余原样抛出 */
export function storageError(e) {
  if (e && e.quota) return e;
  if (isQuotaError(e)) {
    const err = new Error(QUOTA_MSG);
    err.name = 'QuotaExceededError';
    err.quota = true;
    err.cause = e;
    return err;
  }
  if (e && typeof e === 'object' && typeof e.message === 'string') return e;
  return new Error(String(e || '读写本地数据失败'));
}

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('当前浏览器不支持本地数据库')); return; }
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('areas')) db.createObjectStore('areas', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('photos')) {
        const s = db.createObjectStore('photos', { keyPath: 'id' });
        s.createIndex('areaId', 'areaId', { unique: false });
      }
      if (!db.objectStoreNames.contains('boxes')) {
        const s = db.createObjectStore('boxes', { keyPath: 'id' });
        s.createIndex('photoId', 'photoId', { unique: false });
        s.createIndex('areaId', 'areaId', { unique: false });
      }
      if (!db.objectStoreNames.contains('items')) {
        const s = db.createObjectStore('items', { keyPath: 'id' });
        s.createIndex('boxId', 'boxId', { unique: false });
        s.createIndex('areaId', 'areaId', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      // 最近删除：trash 只存列表信息（轻量，列表页直接读），trashData 存被删的快照（含照片）
      if (!db.objectStoreNames.contains('trash')) db.createObjectStore('trash', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('trashData')) db.createObjectStore('trashData', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storageError(req.error || new Error('打开本地数据库失败')));
    req.onblocked = () => reject(new Error('数据库被其他页面占用'));
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storageError(req.error));
  });
}

async function store(name, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(name, mode).objectStore(name);
}

async function withStore(name, mode, fn) {
  try {
    const st = await store(name, mode);
    return await fn(st);
  } catch (e) {
    throw storageError(e);
  }
}

/* 多表单事务：fn(stores, tx) 里同步发出 put/delete/clear，成功一起生效，任何一步失败整体回滚。
   回调必须是同步的（返回 Promise 会在事务提交后才完成，这里直接拒绝）。 */
async function runTx(stores, mode, fn) {
  const dbh = await openDB();
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = dbh.transaction(stores, mode); } catch (e) { reject(storageError(e)); return; }
    let settled = false;
    const fail = (e) => {
      if (settled) return;
      settled = true;
      reject(storageError(e));
    };
    let result;
    try {
      const st = {};
      for (const name of stores) st[name] = tx.objectStore(name);
      result = fn(st, tx);
      if (result && typeof result.then === 'function') {
        try { tx.abort(); } catch (e) { /* ignore */ }
        fail(new Error('事务回调需要同步执行'));
        return;
      }
    } catch (e) {
      try { tx.abort(); } catch (err) { /* ignore */ }
      fail(e);
      return;
    }
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error || new Error('写入被中断'));
  });
}

export const db = {
  async all(name) { return withStore(name, 'readonly', (st) => wrap(st.getAll())); },
  async get(name, key) { return withStore(name, 'readonly', (st) => wrap(st.get(key))); },
  async put(name, value) { return withStore(name, 'readwrite', (st) => wrap(st.put(value))); },
  async del(name, key) { return withStore(name, 'readwrite', (st) => wrap(st.delete(key))); },
  async byIndex(name, index, value) { return withStore(name, 'readonly', (st) => wrap(st.index(index).getAll(value))); },
  async count(name) { return withStore(name, 'readonly', (st) => wrap(st.count())); },
  async clear(name) { return withStore(name, 'readwrite', (st) => wrap(st.clear())); },
  async clearAll() {
    await runTx(STORES, 'readwrite', (st) => { for (const name of STORES) st[name].clear(); });
  },
  async putMany(name, list) {
    if (!list.length) return;
    await runTx([name], 'readwrite', (st) => { for (const item of list) st[name].put(item); });
  },
  async delMany(name, keys) {
    if (!keys.length) return;
    await runTx([name], 'readwrite', (st) => { for (const k of keys) st[name].delete(k); });
  },
  /* 多表原子事务（读写均可）：失败时整批回滚 */
  async tx(stores, fn) {
    const list = Array.from(new Set(Array.isArray(stores) ? stores : [stores]));
    return runTx(list, 'readwrite', fn);
  },
};

export async function getMeta(key, def) {
  const row = await db.get('meta', key);
  return row ? row.value : def;
}

export async function setMeta(key, value) {
  await db.put('meta', { key, value });
}
