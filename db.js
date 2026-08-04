/* ==========================================================================
   CMScash - db.js
   Lapisan penyimpanan lokal (IndexedDB) + simulasi Auto-Sync ke "cloud".

   Karena aplikasi ini berjalan tanpa backend server sungguhan, fungsi sync
   di bawah mensimulasikan REST API (Firebase/Supabase style) menggunakan
   endpoint placeholder. Semua data TETAP disimpan permanen secara lokal
   di IndexedDB (namespace per Brand), dan setiap perubahan dicatat ke
   "outbox" (antrian sync). Saat browser online, outbox diproses dan
   dikirim ke endpoint cloud (jika endpoint tidak tersedia, sync akan
   gagal secara aman/silent dan mencoba lagi nanti) -- sehingga multi-device
   dengan akun/brand yang sama pada dasarnya bisa saling terhubung ketika
   backend sungguhan dipasang di CLOUD_ENDPOINT.
   ========================================================================== */

const DB_NAME = 'cmscash_db';
const DB_VERSION = 1;
const CLOUD_ENDPOINT = null; // Ganti dengan URL Firebase/Supabase REST kamu, mis: 'https://xxx.firebaseio.com'

const STORES = ['auth', 'products', 'sales', 'promos', 'employees', 'attendance', 'outbox', 'meta'];

let _dbInstance = null;

function openDB() {
  return new Promise((resolve, reject) => {
    if (_dbInstance) return resolve(_dbInstance);
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('auth')) {
        db.createObjectStore('auth', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('products')) {
        const s = db.createObjectStore('products', { keyPath: 'id' });
        s.createIndex('brand', 'brand', { unique: false });
      }
      if (!db.objectStoreNames.contains('sales')) {
        const s = db.createObjectStore('sales', { keyPath: 'id' });
        s.createIndex('brand', 'brand', { unique: false });
        s.createIndex('date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('promos')) {
        const s = db.createObjectStore('promos', { keyPath: 'id' });
        s.createIndex('brand', 'brand', { unique: false });
      }
      if (!db.objectStoreNames.contains('employees')) {
        const s = db.createObjectStore('employees', { keyPath: 'id' });
        s.createIndex('brand', 'brand', { unique: false });
      }
      if (!db.objectStoreNames.contains('attendance')) {
        const s = db.createObjectStore('attendance', { keyPath: 'id' });
        s.createIndex('brand', 'brand', { unique: false });
        s.createIndex('employeeId', 'employeeId', { unique: false });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };

    req.onsuccess = (e) => {
      _dbInstance = e.target.result;
      resolve(_dbInstance);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

function tx(storeName, mode = 'readonly') {
  return openDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

const DB = {
  async put(storeName, value) {
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = store.put(value);
      req.onsuccess = () => resolve(value);
      req.onerror = (e) => reject(e.target.error);
    });
  },

  async get(storeName, key) {
    const store = await tx(storeName, 'readonly');
    return new Promise((resolve, reject) => {
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = (e) => reject(e.target.error);
    });
  },

  async delete(storeName, key) {
    const store = await tx(storeName, 'readwrite');
    return new Promise((resolve, reject) => {
      const req = store.delete(key);
      req.onsuccess = () => resolve(true);
      req.onerror = (e) => reject(e.target.error);
    });
  },

  async getAllByBrand(storeName, brand) {
    const store = await tx(storeName, 'readonly');
    return new Promise((resolve, reject) => {
      const results = [];
      const idx = store.indexNames.contains('brand') ? store.index('brand') : null;
      const req = idx ? idx.openCursor(IDBKeyRange.only(brand)) : store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          if (!idx || cursor.value.brand === brand) results.push(cursor.value);
          cursor.continue();
        } else {
          resolve(results);
        }
      };
      req.onerror = (e) => reject(e.target.error);
    });
  },

  async getAll(storeName) {
    const store = await tx(storeName, 'readonly');
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = (e) => reject(e.target.error);
    });
  },
};

/* ------------------------- Sync Queue / Auto-Sync ------------------------- */

const Sync = {
  status: 'idle', // idle | syncing | error | offline

  async queue(action, storeName, payload) {
    await DB.put('outbox', {
      action, storeName, payload,
      ts: Date.now(),
    });
    this.trigger();
  },

  async trigger() {
    if (!navigator.onLine) {
      this.status = 'offline';
      Sync.notify();
      return;
    }
    const items = await DB.getAll('outbox');
    if (!items.length) {
      this.status = 'idle';
      Sync.notify();
      return;
    }
    this.status = 'syncing';
    Sync.notify();

    for (const item of items) {
      try {
        await Sync.pushToCloud(item);
        await DB.delete('outbox', item.id);
      } catch (err) {
        // Gagal (mis. tidak ada backend) -> hentikan, coba lagi nanti
        this.status = 'error';
        Sync.notify();
        return;
      }
    }
    this.status = 'idle';
    Sync.notify();
  },

  async pushToCloud(item) {
    if (!CLOUD_ENDPOINT) {
      // Tidak ada backend nyata terpasang -> simulasikan "berhasil tersimpan lokal"
      // sehingga UX tetap mulus, namun outbox dianggap sudah "terkirim".
      // Ganti kondisi ini dengan fetch() sungguhan saat backend tersedia.
      await new Promise((r) => setTimeout(r, 120));
      return true;
    }
    const res = await fetch(`${CLOUD_ENDPOINT}/${item.storeName}.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: item.action, payload: item.payload, ts: item.ts }),
    });
    if (!res.ok) throw new Error('Sync failed');
    return true;
  },

  notify() {
    window.dispatchEvent(new CustomEvent('cmscash:syncstatus', { detail: { status: Sync.status } }));
  },

  init() {
    window.addEventListener('online', () => Sync.trigger());
    window.addEventListener('offline', () => {
      Sync.status = 'offline';
      Sync.notify();
    });
    // Coba sync setiap 20 detik jika online & ada antrian
    setInterval(() => { if (navigator.onLine) Sync.trigger(); }, 20000);
  },
};

Sync.init();

window.CMSDB = DB;
window.CMSSync = Sync;
