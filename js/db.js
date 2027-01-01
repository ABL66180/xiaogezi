// IndexedDB 封装（原生，无依赖）
const DB_NAME = 'xiaogezi';
const DB_VER = 2; // v2：新增「最近删除」两个存储（trash 列表信息 / trashData 快照）
const STORES = ['areas', 'photos', 'boxes', 'items', 'meta', 'trash', 'trashData'];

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
    req.onerror = () => reject(req.error || new Error('打开本地数据库失败'));
    req.onblocked = () => reject(new Error('数据库被其他页面占用'));
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(name, mode).objectStore(name);
}

export const db = {
  async all(name) { return wrap((await store(name)).getAll()); },
  async get(name, key) { return wrap((await store(name)).get(key)); },
  async put(name, value) { return wrap((await store(name, 'readwrite')).put(value)); },
  async del(name, key) { return wrap((await store(name, 'readwrite')).delete(key)); },
  async byIndex(name, index, value) { return wrap((await store(name)).index(index).getAll(value)); },
  async count(name) { return wrap((await store(name)).count()); },
  async clear(name) { return wrap((await store(name, 'readwrite')).clear()); },
  async clearAll() {
    for (const s of STORES) await this.clear(s);
  },
  async putMany(name, list) {
    if (!list.length) return;
    const dbh = await openDB();
    await new Promise((resolve, reject) => {
      const tx = dbh.transaction(name, 'readwrite');
      const st = tx.objectStore(name);
      for (const item of list) st.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('写入被中断'));
    });
  },
  async delMany(name, keys) {
    if (!keys.length) return;
    const dbh = await openDB();
    await new Promise((resolve, reject) => {
      const tx = dbh.transaction(name, 'readwrite');
      const st = tx.objectStore(name);
      for (const k of keys) st.delete(k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('删除被中断'));
    });
  },
};

export async function getMeta(key, def) {
  const row = await db.get('meta', key);
  return row ? row.value : def;
}

export async function setMeta(key, value) {
  await db.put('meta', { key, value });
}
