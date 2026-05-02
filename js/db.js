/* IndexedDB ラッパー (グローバル: window.MemorizeDB) */
(function () {
  const DB_NAME = 'memorize-db';
  const DB_VERSION = 1;

  /** stores:
   *   materials: {id, title, type:'image'|'pdf', tags:[], blob, pages, createdAt, updatedAt, studyCount, lastStudiedAt, bookmarked}
   *   markers:   {id, materialId, page, strokes:[{tool,color,size,points:[[x,y],...]}], updatedAt}
   *   tags:      {name}
   *   settings:  {key, value}
   *   stats:     {id, materialId, action, ts}
   */
  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains('materials')) {
          const s = db.createObjectStore('materials', { keyPath: 'id', autoIncrement: true });
          s.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('markers')) {
          const s = db.createObjectStore('markers', { keyPath: 'id', autoIncrement: true });
          s.createIndex('byMaterial', ['materialId', 'page'], { unique: true });
        }
        if (!db.objectStoreNames.contains('tags')) {
          db.createObjectStore('tags', { keyPath: 'name' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('stats')) {
          const s = db.createObjectStore('stats', { keyPath: 'id', autoIncrement: true });
          s.createIndex('byMaterial', 'materialId');
          s.createIndex('byTs', 'ts');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  let _dbPromise = null;
  function db() {
    if (!_dbPromise) _dbPromise = open();
    return _dbPromise;
  }

  function tx(stores, mode = 'readonly') {
    return db().then((d) => d.transaction(stores, mode));
  }

  function reqAsPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // ===== Materials =====
  async function addMaterial(material) {
    const t = await tx(['materials'], 'readwrite');
    const now = Date.now();
    material.createdAt = material.createdAt || now;
    material.updatedAt = now;
    material.studyCount = material.studyCount || 0;
    material.tags = material.tags || [];
    material.bookmarked = material.bookmarked || false;
    // 並び替え用 index: 既定で createdAt をそのまま使う (DESC で新しいものが先頭)
    if (typeof material.sortIndex !== 'number') material.sortIndex = now;
    return reqAsPromise(t.objectStore('materials').add(material));
  }
  /** @param {object} material
   *  @param {object} [opts]
   *  @param {boolean} [opts.preserveTimestamps] true で updatedAt を更新しない */
  async function updateMaterial(material, opts = {}) {
    const t = await tx(['materials'], 'readwrite');
    if (!opts.preserveTimestamps) material.updatedAt = Date.now();
    return reqAsPromise(t.objectStore('materials').put(material));
  }
  async function getMaterial(id) {
    const t = await tx(['materials']);
    return reqAsPromise(t.objectStore('materials').get(id));
  }
  async function listMaterials() {
    const t = await tx(['materials']);
    return reqAsPromise(t.objectStore('materials').getAll());
  }
  async function deleteMaterial(id) {
    const t = await tx(['materials', 'markers', 'stats'], 'readwrite');
    t.objectStore('materials').delete(id);
    // markers の該当を削除
    const idx = t.objectStore('markers').index('byMaterial');
    const range = IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
    await new Promise((resolve, reject) => {
      const cur = idx.openCursor(range);
      cur.onsuccess = (e) => {
        const c = e.target.result;
        if (c) { c.delete(); c.continue(); } else resolve();
      };
      cur.onerror = () => reject(cur.error);
    });
    // stats の該当も削除
    const sidx = t.objectStore('stats').index('byMaterial');
    await new Promise((resolve, reject) => {
      const cur = sidx.openCursor(IDBKeyRange.only(id));
      cur.onsuccess = (e) => {
        const c = e.target.result;
        if (c) { c.delete(); c.continue(); } else resolve();
      };
      cur.onerror = () => reject(cur.error);
    });
    return new Promise((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  // ===== Markers =====
  async function getMarkers(materialId, page = 0) {
    const t = await tx(['markers']);
    const idx = t.objectStore('markers').index('byMaterial');
    const r = await reqAsPromise(idx.get([materialId, page]));
    return r || { materialId, page, strokes: [] };
  }
  async function saveMarkers(rec) {
    const t = await tx(['markers'], 'readwrite');
    rec.updatedAt = Date.now();
    // 既存があれば id を引き継ぐ
    const idx = t.objectStore('markers').index('byMaterial');
    const existing = await reqAsPromise(idx.get([rec.materialId, rec.page]));
    if (existing && existing.id) rec.id = existing.id;
    return reqAsPromise(t.objectStore('markers').put(rec));
  }
  async function clearMarkers(materialId, page = 0) {
    const rec = await getMarkers(materialId, page);
    rec.strokes = [];
    return saveMarkers(rec);
  }

  // ===== Tags =====
  async function listTags() {
    const t = await tx(['tags']);
    return reqAsPromise(t.objectStore('tags').getAll());
  }
  async function addTag(name) {
    const t = await tx(['tags'], 'readwrite');
    return reqAsPromise(t.objectStore('tags').put({ name }));
  }
  async function removeTag(name) {
    const t = await tx(['tags'], 'readwrite');
    return reqAsPromise(t.objectStore('tags').delete(name));
  }

  // ===== Settings =====
  async function getSetting(key, fallback = null) {
    const t = await tx(['settings']);
    const r = await reqAsPromise(t.objectStore('settings').get(key));
    return r ? r.value : fallback;
  }
  async function setSetting(key, value) {
    const t = await tx(['settings'], 'readwrite');
    return reqAsPromise(t.objectStore('settings').put({ key, value }));
  }

  // ===== Stats =====
  async function logStat(materialId, action) {
    const t = await tx(['stats'], 'readwrite');
    return reqAsPromise(t.objectStore('stats').add({ materialId, action, ts: Date.now() }));
  }
  async function listStats() {
    const t = await tx(['stats']);
    return reqAsPromise(t.objectStore('stats').getAll());
  }

  // ===== Export / Import =====
  async function exportAll() {
    const [materials, tags, settings, stats] = await Promise.all([
      listMaterials(), listTags(), (async () => {
        const t = await tx(['settings']); return reqAsPromise(t.objectStore('settings').getAll());
      })(), listStats()
    ]);
    const t = await tx(['markers']);
    const markers = await reqAsPromise(t.objectStore('markers').getAll());
    // 添付データ (data: ArrayBuffer / 旧 blob: Blob) を base64 に
    const matsOut = await Promise.all(materials.map(async (m) => {
      const out = { ...m };
      if (m.data instanceof ArrayBuffer) {
        out.dataBase64 = arrayBufferToBase64(m.data);
      } else if (m.blob) {
        out.dataBase64 = await blobToBase64(m.blob);
      }
      delete out.data;
      delete out.blob;
      return out;
    }));
    return { version: 2, exportedAt: Date.now(), materials: matsOut, markers, tags, settings, stats };
  }
  async function importAll(data, { merge = true } = {}) {
    if (!data || !data.materials) throw new Error('不正なバックアップです');
    if (!merge) {
      const d = await db();
      const t = d.transaction(['materials','markers','tags','settings','stats'], 'readwrite');
      ['materials','markers','tags','settings','stats'].forEach((s) => t.objectStore(s).clear());
      await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
    }
    for (const m of data.materials) {
      const copy = { ...m };
      // 新形式: dataBase64 → ArrayBuffer
      if (copy.dataBase64) {
        copy.data = base64ToArrayBuffer(copy.dataBase64);
        delete copy.dataBase64;
      }
      // 旧形式: blobBase64 → ArrayBuffer (data に統一)
      if (copy.blobBase64) {
        const buf = base64DataUrlToArrayBuffer(copy.blobBase64);
        if (buf) copy.data = buf;
        delete copy.blobBase64;
      }
      // 旧 blob プロパティが残っていても保存しない (data に統一)
      delete copy.blob;
      delete copy.id;
      const newId = await addMaterial(copy);
      if (data.markers) {
        for (const mk of data.markers.filter((x) => x.materialId === m.id)) {
          const c = { ...mk, materialId: newId };
          delete c.id;
          await saveMarkers(c);
        }
      }
    }
    if (data.tags) for (const t of data.tags) await addTag(t.name);
    if (data.settings) for (const s of data.settings) await setSetting(s.key, s.value);
    return true;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function base64DataUrlToArrayBuffer(dataUrl) {
    // "data:xxx;base64,AAAA..." or just base64
    const idx = dataUrl.indexOf(',');
    const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
    try { return base64ToArrayBuffer(b64); } catch { return null; }
  }

  window.MemorizeDB = {
    addMaterial, updateMaterial, getMaterial, listMaterials, deleteMaterial,
    getMarkers, saveMarkers, clearMarkers,
    listTags, addTag, removeTag,
    getSetting, setSetting,
    logStat, listStats,
    exportAll, importAll
  };
})();
