/* 공부 학습기 웹 — 저장소 (IndexedDB)
 * 폴더·문제집·문항·기록은 메모리에 모두 올려 두고, 바뀔 때마다 IndexedDB에 저장한다.
 * 그림(문제 이미지, 모범답안, 내 답안, 연습장)은 blobs 저장소에 키로 보관한다.
 *   img:<문항id>  문제 이미지
 *   model:<문항id> 모범답안 이미지
 *   draw:<문항id>  마지막으로 그린 답안
 *   scratch:<문항id> 마지막 연습장
 */
'use strict';

const DB_NAME = 'study-learner';
const DB_VERSION = 1;
const RECORD_STORES = ['folders', 'sets', 'questions', 'sessions'];

const S = {
  folders: new Map(),
  sets: new Map(),
  questions: new Map(),
  sessions: new Map(),
  meta: {},
};

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of RECORD_STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 한 저장소에 여러 작업을 묶어서 실행 */
async function withStore(store, mode, work) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const os = t.objectStore(store);
    let result;
    try { result = work(os); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('저장이 취소되었어요'));
  });
}

const DB = {
  async loadAll() {
    const db = await openDB();
    for (const name of RECORD_STORES) {
      const rows = await reqP(db.transaction(name).objectStore(name).getAll());
      S[name] = new Map(rows.map(r => [r.id, r]));
    }
    const metaStore = db.transaction('meta').objectStore('meta');
    const keys = await reqP(metaStore.getAllKeys());
    const values = await reqP(db.transaction('meta').objectStore('meta').getAll());
    S.meta = {};
    keys.forEach((k, i) => { S.meta[k] = values[i]; });
  },

  /** 기록 저장 (메모리 + IndexedDB) */
  save(kind, ...objs) {
    for (const o of objs) S[kind].set(o.id, o);
    return withStore(kind, 'readwrite', os => { for (const o of objs) os.put(o); })
      .catch(err => { console.error(err); UI.toast('저장하지 못했어요: ' + err.message); });
  },

  remove(kind, ...ids) {
    for (const id of ids) S[kind].delete(id);
    return withStore(kind, 'readwrite', os => { for (const id of ids) os.delete(id); })
      .catch(err => console.error(err));
  },

  setMeta(key, value) {
    S.meta[key] = value;
    return withStore('meta', 'readwrite', os => os.put(value, key)).catch(console.error);
  },

  async getBlob(key) {
    const db = await openDB();
    return reqP(db.transaction('blobs').objectStore('blobs').get(key));
  },

  putBlob(key, blob) {
    BlobURLs.forget(key);
    if (!blob) return DB.delBlobs([key]);
    return withStore('blobs', 'readwrite', os => os.put(blob, key));
  },

  putBlobs(entries) {
    entries.forEach(([k]) => BlobURLs.forget(k));
    return withStore('blobs', 'readwrite', os => { for (const [k, b] of entries) os.put(b, k); });
  },

  delBlobs(keys) {
    keys.forEach(k => BlobURLs.forget(k));
    return withStore('blobs', 'readwrite', os => { for (const k of keys) os.delete(k); })
      .catch(console.error);
  },

  async allBlobKeys() {
    const db = await openDB();
    return reqP(db.transaction('blobs').objectStore('blobs').getAllKeys());
  },

  async clearAll() {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const t = db.transaction([...RECORD_STORES, 'blobs', 'meta'], 'readwrite');
      for (const name of [...RECORD_STORES, 'blobs', 'meta']) t.objectStore(name).clear();
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
    for (const name of RECORD_STORES) S[name] = new Map();
    S.meta = {};
    BlobURLs.clear();
  },
};

/** 그림 표시용 주소 캐시 */
const BlobURLs = {
  cache: new Map(),
  async get(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const blob = await DB.getBlob(key);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this.cache.set(key, url);
    return url;
  },
  forget(key) {
    const url = this.cache.get(key);
    if (url) URL.revokeObjectURL(url);
    this.cache.delete(key);
  },
  clear() { for (const k of [...this.cache.keys()]) this.forget(k); },
};

function newId() {
  if (window.crypto && crypto.randomUUID) {
    try { return crypto.randomUUID(); } catch (_) { /* http 접속 등 */ }
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** PDF 중복 확인용 지문 (https면 SHA-256, 아니면 간단한 해시) */
async function fileFingerprint(buffer) {
  if (window.crypto && crypto.subtle) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) { /* 아래 방식 사용 */ }
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619);
    h2 = Math.imul(h2 + bytes[i], 2654435761) ^ (h2 >>> 13);
  }
  return 'fnv-' + bytes.length + '-' + (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
}
