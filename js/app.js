/* メインアプリ - 画面遷移、エディタ操作、各種ボタンの結線 */
import { renderLibrary, addImageMaterial, addPdfMaterial } from './library.js';
import { openPdf, renderPdfPage, loadImage, makeThumbFromImage } from './pdf-loader.js';

const DB = window.MemorizeDB;

// 状態
const State = {
  current: null,          // 現在開いている material
  page: 1,
  pdfDoc: null,
  engine: null,
  saveTimer: null,
  pendingStats: null,     // クイズ統計のバッファ (完走時のみ確定)
};

// ===== 起動 =====
init().catch((e) => { console.error(e); toast('起動エラー: ' + e.message); });

async function init() {
  // テーマ
  const theme = await DB.getSetting('theme', 'dark');
  if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');

  // エンジン作成
  State.engine = window.MemorizeMarker.createEngine({
    stage: document.getElementById('canvas-stage'),
    baseCanvas: document.getElementById('canvas-base'),
    markerCanvas: document.getElementById('canvas-marker'),
    wrap: document.getElementById('canvas-wrap'),
    onChange: () => scheduleSave(),
    onTap: (idx) => { /* タップ統計 */ }
  });

  // ライブラリ表示
  await renderLibrary();

  bindLibraryUI();
  bindEditorUI();
  bindStatsAndTagsUI();

  // 起動引数でID指定
  const params = new URLSearchParams(location.search);
  const openId = params.get('open');
  if (openId) openMaterial(parseInt(openId, 10));

  // 教材を開くイベント
  window.addEventListener('open-material', (e) => openMaterial(e.detail.id));

  // 向き変更で再フィット
  window.addEventListener('orientationchange', () => {
    setTimeout(() => State.engine && State.engine.resetView(), 100);
  });
}

// ===== 画面遷移 =====
function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ===== ライブラリ UI =====
function bindLibraryUI() {
  const fab = document.getElementById('fab-add');
  const sheet = document.getElementById('add-sheet');
  fab.addEventListener('click', () => sheet.classList.remove('hidden'));
  document.getElementById('add-cancel').addEventListener('click', () => sheet.classList.add('hidden'));
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.classList.add('hidden'); });

  document.getElementById('add-camera').addEventListener('click', () => {
    sheet.classList.add('hidden');
    document.getElementById('file-camera').click();
  });
  document.getElementById('add-photo').addEventListener('click', () => {
    sheet.classList.add('hidden');
    document.getElementById('file-photo').click();
  });
  document.getElementById('add-pdf').addEventListener('click', () => {
    sheet.classList.add('hidden');
    document.getElementById('file-pdf').click();
  });

  document.getElementById('file-camera').addEventListener('change', onPickImage);
  document.getElementById('file-photo').addEventListener('change', onPickImage);
  document.getElementById('file-pdf').addEventListener('change', onPickPdf);

  // 検索
  const searchBar = document.getElementById('search-bar');
  document.getElementById('btn-search').addEventListener('click', () => {
    searchBar.classList.toggle('hidden');
    if (!searchBar.classList.contains('hidden')) {
      document.getElementById('search-input').focus();
    }
  });
  let searchTimer = null;
  document.getElementById('search-input').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      renderLibrary(e.target.value, document.getElementById('filter-tag').value);
    }, 200);
  });
  document.getElementById('filter-tag').addEventListener('change', (e) => {
    renderLibrary(document.getElementById('search-input').value, e.target.value);
  });

  // メニュー
  const menu = document.getElementById('menu-sheet');
  document.getElementById('btn-menu').addEventListener('click', () => menu.classList.remove('hidden'));
  document.getElementById('menu-close').addEventListener('click', () => menu.classList.add('hidden'));
  menu.addEventListener('click', (e) => { if (e.target === menu) menu.classList.add('hidden'); });

  document.getElementById('menu-stats').addEventListener('click', () => {
    menu.classList.add('hidden');
    showStats();
  });
  document.getElementById('menu-tags').addEventListener('click', () => {
    menu.classList.add('hidden');
    showTags();
  });
  document.getElementById('menu-export').addEventListener('click', async () => {
    menu.classList.add('hidden');
    await exportBackup();
  });
  document.getElementById('menu-import').addEventListener('click', () => {
    menu.classList.add('hidden');
    document.getElementById('file-import').click();
  });
  document.getElementById('file-import').addEventListener('change', onPickImport);
  document.getElementById('menu-theme').addEventListener('click', () => {
    menu.classList.add('hidden');
    toggleTheme();
  });
  document.getElementById('menu-about').addEventListener('click', () => {
    menu.classList.add('hidden');
    alert('暗記マーカー\n\n画像やPDFをマーカーで隠して暗記学習するPWAアプリです。\nオフラインでもご利用いただけます。\n\n使い方は index.html のページをご覧ください。');
  });
}

async function onPickImage(e) {
  const files = [...e.target.files];
  if (files.length === 0) return;
  e.target.value = '';
  showLoading('画像を取り込み中…');
  try {
    let lastId = null;
    for (const f of files) lastId = await addImageMaterial(f);
    await renderLibrary();
    toast(`${files.length}件の画像を追加しました`);
    // 取り込み直後の自動オープンは「学習」ではないので統計に計上しない
    if (files.length === 1) openMaterial(lastId, { count: false });
  } catch (err) {
    console.error(err);
    toast('画像の追加に失敗しました');
  } finally {
    hideLoading();
  }
}

async function onPickPdf(e) {
  const f = e.target.files[0];
  if (!f) return;
  e.target.value = '';
  showLoading('PDFを取り込み中…');
  try {
    const id = await addPdfMaterial(f);
    await renderLibrary();
    toast('PDFを追加しました');
    // 取り込み直後の自動オープンは「学習」ではないので統計に計上しない
    openMaterial(id, { count: false });
  } catch (err) {
    console.error(err);
    toast('PDFの追加に失敗しました（オンラインで再試行してください）');
  } finally {
    hideLoading();
  }
}

async function onPickImport(e) {
  const f = e.target.files[0];
  if (!f) return;
  e.target.value = '';
  if (!confirm('バックアップを読み込みますか？\n（既存データに追加されます）')) return;
  showLoading('インポート中…');
  try {
    const text = await f.text();
    const data = JSON.parse(text);
    await DB.importAll(data, { merge: true });
    await renderLibrary();
    toast('インポートしました');
  } catch (err) {
    console.error(err);
    toast('インポートに失敗しました: ' + err.message);
  } finally {
    hideLoading();
  }
}

async function exportBackup() {
  showLoading('書き出し中…');
  try {
    const data = await DB.exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `memorize-backup-${formatTs(Date.now())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('バックアップを書き出しました');
  } catch (err) {
    console.error(err);
    toast('書き出しに失敗しました');
  } finally {
    hideLoading();
  }
}

async function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme');
  const next = cur === 'light' ? 'dark' : 'light';
  if (next === 'light') document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  await DB.setSetting('theme', next);
  toast(`テーマ: ${next === 'light' ? 'ライト' : 'ダーク'}`);
}

// ===== エディタ UI =====
function bindEditorUI() {
  document.getElementById('btn-back').addEventListener('click', () => closeEditor());

  // ツールバー
  const tools = document.querySelectorAll('.tool-btn[data-tool]');
  tools.forEach((b) => {
    b.addEventListener('click', () => {
      tools.forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      const tool = b.dataset.tool;
      State.engine.setTool(tool);
      if (tool === 'note') promptNote();
    });
  });
  // 既定: marker
  document.querySelector('[data-tool="marker"]').classList.add('active');

  // カラー
  const colors = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#000000', '#ffffff'];
  const row = document.getElementById('color-row');
  colors.forEach((c, i) => {
    const sw = document.createElement('div');
    sw.className = 'color-swatch';
    sw.style.background = c;
    if (i === 0) sw.classList.add('active');
    sw.addEventListener('click', () => {
      row.querySelectorAll('.color-swatch').forEach((x) => x.classList.remove('active'));
      sw.classList.add('active');
      State.engine.setColor(c);
    });
    row.appendChild(sw);
  });
  // カスタムカラー
  const custom = document.createElement('input');
  custom.type = 'color';
  custom.className = 'color-swatch';
  custom.title = 'カスタム色';
  custom.style.padding = '0';
  custom.addEventListener('input', () => {
    row.querySelectorAll('.color-swatch').forEach((x) => x.classList.remove('active'));
    custom.classList.add('active');
    State.engine.setColor(custom.value);
  });
  row.appendChild(custom);

  // 太さ (現在値を表示)
  const range = document.getElementById('size-range');
  const sizeValue = document.getElementById('size-value');
  const updateSize = () => {
    const v = parseInt(range.value, 10);
    State.engine.setSize(v);
    if (sizeValue) sizeValue.textContent = v;
  };
  range.addEventListener('input', updateSize);
  updateSize();

  // 操作系
  document.getElementById('btn-undo').addEventListener('click', () => State.engine.undo());
  document.getElementById('btn-redo').addEventListener('click', () => State.engine.redo());
  document.getElementById('btn-toggle-all').addEventListener('click', () => {
    const r = State.engine.toggleRevealAll();
    toast(r ? '全部表示' : '全部隠す');
  });
  document.getElementById('btn-rotate').addEventListener('click', () => State.engine.rotate90());

  // ページナビ
  document.getElementById('page-prev').addEventListener('click', () => changePage(-1));
  document.getElementById('page-next').addEventListener('click', () => changePage(1));

  // クイズ
  document.getElementById('btn-quiz').addEventListener('click', startQuiz);
  document.getElementById('quiz-show').addEventListener('click', () => State.engine.quizShow());
  document.getElementById('quiz-known').addEventListener('click', () => quizAnswer(true));
  document.getElementById('quiz-unknown').addEventListener('click', () => quizAnswer(false));
  document.getElementById('quiz-exit').addEventListener('click', endQuiz);

  // More メニュー
  const more = document.getElementById('more-sheet');
  document.getElementById('btn-more').addEventListener('click', () => more.classList.remove('hidden'));
  document.getElementById('more-close').addEventListener('click', () => more.classList.add('hidden'));
  more.addEventListener('click', (e) => { if (e.target === more) more.classList.add('hidden'); });

  document.getElementById('more-clear').addEventListener('click', () => {
    if (!confirm('現在のページのマーカーをすべて消去しますか?')) return;
    State.engine.clearAll();
    more.classList.add('hidden');
  });
  document.getElementById('more-rename').addEventListener('click', async () => {
    if (!State.current) return;
    const name = prompt('タイトル', State.current.title || '');
    if (name == null) return;
    State.current.title = name.trim() || State.current.title;
    await DB.updateMaterial(State.current);
    document.getElementById('editor-title').textContent = State.current.title;
    more.classList.add('hidden');
    toast('タイトルを変更しました');
  });
  document.getElementById('more-tag').addEventListener('click', async () => {
    if (!State.current) return;
    const cur = (State.current.tags || []).join(', ');
    const v = prompt('タグをカンマ区切りで入力', cur);
    if (v == null) return;
    const tags = v.split(',').map((s) => s.trim()).filter(Boolean);
    State.current.tags = tags;
    await DB.updateMaterial(State.current);
    for (const t of tags) await DB.addTag(t);
    more.classList.add('hidden');
    toast('タグを更新しました');
  });
  document.getElementById('more-bookmark').addEventListener('click', async () => {
    if (!State.current) return;
    State.current.bookmarked = !State.current.bookmarked;
    await DB.updateMaterial(State.current);
    more.classList.add('hidden');
    toast(State.current.bookmarked ? '🔖しおり追加' : 'しおり解除');
  });
  document.getElementById('more-rotate-page').addEventListener('click', () => {
    State.engine.rotate90();
    more.classList.add('hidden');
  });
  document.getElementById('more-share').addEventListener('click', () => {
    const url = State.engine.exportFlatPNG();
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(State.current?.title || 'page')}-p${State.page}.png`;
    a.click();
    more.classList.add('hidden');
    toast('画像を保存しました');
  });
  document.getElementById('more-delete').addEventListener('click', async () => {
    if (!State.current) return;
    if (!confirm(`「${State.current.title}」を削除しますか?`)) return;
    await DB.deleteMaterial(State.current.id);
    more.classList.add('hidden');
    closeEditor();
    await renderLibrary();
    toast('削除しました');
  });
}

function promptNote() {
  // 簡易メモ: タイトルに付加するだけ
  const v = prompt('メモを残す（タイトル末尾に追加されます）', '');
  if (!v || !State.current) {
    document.querySelector('[data-tool="marker"]').click();
    return;
  }
  State.current.title = (State.current.title || '無題') + ' [' + v + ']';
  DB.updateMaterial(State.current).then(() => {
    document.getElementById('editor-title').textContent = State.current.title;
  });
  document.querySelector('[data-tool="marker"]').click();
}

// ===== 教材を開く =====
/** material から表示用の Blob を取得する。
 *   - 新形式: material.data (ArrayBuffer) → 即 Blob
 *   - 旧形式: material.blob (Blob) → arrayBuffer() を試行、成功したら data に移行
 *   失敗した古い Blob は IDB から削除して、ユーザーに再取り込みを促す。 */
async function getMaterialBlob(m) {
  if (!m) throw new Error('教材データがありません');
  // 新形式: ArrayBuffer
  if (m.data instanceof ArrayBuffer) {
    return new Blob([m.data], { type: m.mime || guessMime(m.type) });
  }
  // 旧形式: Blob → ArrayBuffer に移行
  if (m.blob instanceof Blob) {
    try {
      const buf = await m.blob.arrayBuffer();
      // 移行: ArrayBuffer 化して保存し直す (タイムスタンプは保持)
      m.data = buf;
      m.mime = m.mime || m.blob.type || guessMime(m.type);
      delete m.blob;
      try { await DB.updateMaterial(m, { preserveTimestamps: true }); } catch (e) { console.warn(e); }
      return new Blob([buf], { type: m.mime });
    } catch (e) {
      // iOS の IDB Blob 失効バグ: もう復元できない
      console.error('Blob 失効', e);
      throw new Error('ファイルが iOS の制限で読めなくなっています。\n削除して再度取り込んでください。');
    }
  }
  throw new Error('ファイルデータが見つかりません');
}
function guessMime(type) {
  return type === 'pdf' ? 'application/pdf' : 'image/jpeg';
}

async function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

async function openMaterial(id, opts = {}) {
  // count: 学習統計をカウントするか（取り込み直後の自動オープン等では false）
  const { count = true } = opts;
  showLoading('読み込み中…');
  try {
    const m = await DB.getMaterial(id);
    if (!m) { toast('見つかりません'); return; }

    // 念のため、別教材への切替時はクイズの未確定バッファを破棄してリセット
    if (State.pendingStats) discardPendingQuizStats();
    if (State.engine) State.engine.endQuiz();
    document.getElementById('quiz-bar').classList.add('hidden');

    // 1) 先にエディタ画面へ遷移してレイアウトを確定させる
    //    （canvas-wrap が 0×0 のまま fitTransform が走ると scale=0 → 真っ黒になる）
    State.current = m;
    State.page = 1;
    State.pdfDoc = null;
    document.getElementById('editor-title').textContent = m.title || '無題';
    showView('view-editor');
    await nextFrame();
    State.engine.resetView();

    // 2) material.data (ArrayBuffer) から Blob を構築
    //    旧 Blob 形式の教材は ArrayBuffer に自動移行する
    const safeBlob = await getMaterialBlob(m);

    if (m.type === 'pdf') {
      document.getElementById('page-nav').classList.remove('hidden');
      State.pdfDoc = await openPdf(safeBlob);
      await renderCurrentPage();
    } else {
      document.getElementById('page-nav').classList.add('hidden');
      const url = URL.createObjectURL(safeBlob);
      try {
        const img = await loadImage(url);
        State.engine.drawBaseImage(img);
      } finally {
        URL.revokeObjectURL(url);
      }
      const mk = await DB.getMarkers(m.id, 0);
      State.engine.setStrokes(mk.strokes);
    }

    // 3) もう一度フィット（iOS で表示が落ち着くタイミングを待つ）
    await nextFrame();
    State.engine.resetView();

    // 学習回数を加算するのは明示的に開いたとき（ライブラリからのタップ）のみ
    if (count) {
      m.studyCount = (m.studyCount || 0) + 1;
      m.lastStudiedAt = Date.now();
      await DB.updateMaterial(m);
      DB.logStat(m.id, 'open');
    }
  } catch (err) {
    console.error(err);
    toast('開くのに失敗しました: ' + (err.message || err));
    // 失敗時はライブラリへ戻る
    State.current = null;
    State.pdfDoc = null;
    showView('view-library');
  } finally {
    hideLoading();
  }
}

async function renderCurrentPage() {
  const doc = State.pdfDoc;
  if (!doc) return;
  document.getElementById('page-label').textContent = `${State.page}/${doc.numPages}`;
  showLoading(`ページ ${State.page} を描画中…`);
  try {
    const c = await renderPdfPage(doc, State.page, 2);
    State.engine.drawBaseCanvas(c);
    const mk = await DB.getMarkers(State.current.id, State.page);
    State.engine.setStrokes(mk.strokes);
    await nextFrame();
    State.engine.resetView();
  } finally {
    hideLoading();
  }
}

async function changePage(delta) {
  if (!State.pdfDoc) return;
  // ページ切替はクイズの境界とみなし、未完走なら破棄してリセット
  if (State.pendingStats) discardPendingQuizStats();
  if (State.engine) State.engine.endQuiz();
  document.getElementById('quiz-bar').classList.add('hidden');
  await flushSaveNow();
  const next = State.page + delta;
  if (next < 1 || next > State.pdfDoc.numPages) return;
  State.page = next;
  await renderCurrentPage();
}

function closeEditor() {
  // クイズ未完走で別画面に戻る → 途中なので統計は破棄
  if (State.pendingStats && State.pendingStats.answered < State.pendingStats.total) {
    discardPendingQuizStats();
  } else {
    // 完走済みでまだ flush していなければ確定
    flushPendingQuizStats();
  }
  if (State.engine) State.engine.endQuiz();
  document.getElementById('quiz-bar').classList.add('hidden');
  flushSaveNow();
  State.current = null;
  State.pdfDoc = null;
  showView('view-library');
  renderLibrary();
}

// ===== 自動保存 =====
function scheduleSave() {
  clearTimeout(State.saveTimer);
  State.saveTimer = setTimeout(flushSaveNow, 600);
}
async function flushSaveNow() {
  if (!State.current) return;
  const strokes = State.engine.getStrokes();
  const page = State.current.type === 'pdf' ? State.page : 0;
  await DB.saveMarkers({ materialId: State.current.id, page, strokes });
}

// ===== クイズ =====
/* クイズ統計はバッファして「全マーカーを最後まで実施したとき」だけ DB に確定する。
   途中で別教材に切り替えた / クイズを X で抜けた場合は破棄する。 */
function startQuiz() {
  const total = State.engine.startQuiz();
  if (total === 0) { toast('まずマーカーを引いてください'); return; }
  document.getElementById('quiz-bar').classList.remove('hidden');
  updateQuizUI();
  // バッファ初期化（quiz_start もバッファ）
  State.pendingStats = {
    materialId: State.current.id,
    total,
    answered: 0,
    entries: [{ action: 'quiz_start' }]
  };
}
function updateQuizUI() {
  const c = State.engine.quizCurrent();
  document.getElementById('quiz-progress').textContent = `${c.idx + 1}/${c.total}`;
}
function quizAnswer(remembered) {
  // バッファに積むだけ。確定は完走時のみ。
  if (State.pendingStats) {
    State.pendingStats.entries.push({
      action: remembered ? 'remember_ok' : 'remember_ng'
    });
    State.pendingStats.answered++;
  }
  const next = State.engine.quizNext(remembered);
  if (!next) {
    // 完走 → ここで初めて DB に確定
    flushPendingQuizStats();
    toast('クイズ完了！記録しました');
    document.getElementById('quiz-bar').classList.add('hidden');
    return;
  }
  updateQuizUI();
}
function endQuiz() {
  // ユーザーが ✖ で抜けた → 途中なので破棄
  if (State.pendingStats && State.pendingStats.answered < State.pendingStats.total) {
    discardPendingQuizStats();
  } else {
    flushPendingQuizStats();
  }
  State.engine.endQuiz();
  document.getElementById('quiz-bar').classList.add('hidden');
}
/** バッファした統計を IndexedDB に確定する */
function flushPendingQuizStats() {
  const p = State.pendingStats;
  if (!p) return;
  for (const e of p.entries) {
    DB.logStat(p.materialId, e.action);
  }
  State.pendingStats = null;
}
/** バッファを破棄（途中離脱・教材切替時） */
function discardPendingQuizStats() {
  State.pendingStats = null;
}

// ===== 統計画面 =====
function bindStatsAndTagsUI() {
  document.getElementById('stats-back').addEventListener('click', () => showView('view-library'));
  document.getElementById('tags-back').addEventListener('click', () => showView('view-library'));
  document.getElementById('tag-add').addEventListener('click', async () => {
    const v = document.getElementById('tag-input').value.trim();
    if (!v) return;
    await DB.addTag(v);
    document.getElementById('tag-input').value = '';
    showTags();
  });
  document.getElementById('tag-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('tag-add').click();
  });
}
async function showStats() {
  const stats = await DB.listStats();
  const mats = await DB.listMaterials();
  const map = {};
  stats.forEach((s) => { map[s.materialId] = (map[s.materialId] || 0) + 1; });
  const total = stats.length;
  const totalOk = stats.filter((s) => s.action === 'remember_ok').length;
  const totalNg = stats.filter((s) => s.action === 'remember_ng').length;
  const sumEl = document.getElementById('stats-summary');
  sumEl.innerHTML = `
    <div class="stat-card"><div class="num">${mats.length}</div><div class="lbl">教材数</div></div>
    <div class="stat-card"><div class="num">${total}</div><div class="lbl">学習アクション</div></div>
    <div class="stat-card"><div class="num">${totalOk}</div><div class="lbl">○できた</div></div>
    <div class="stat-card"><div class="num">${totalNg}</div><div class="lbl">×もう一度</div></div>
  `;
  const list = document.getElementById('stats-list');
  list.innerHTML = '';
  mats.sort((a, b) => (b.studyCount || 0) - (a.studyCount || 0)).forEach((m) => {
    const row = document.createElement('div');
    row.className = 'stat-row';
    row.innerHTML = `<span>${escapeHtml(m.title || '無題')}</span><span>${m.studyCount || 0}回</span>`;
    list.appendChild(row);
  });
  showView('view-stats');
}
async function showTags() {
  const tags = await DB.listTags();
  const list = document.getElementById('tag-list');
  list.innerHTML = '';
  tags.forEach((t) => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = `${escapeHtml(t.name)} <button>×</button>`;
    chip.querySelector('button').addEventListener('click', async () => {
      await DB.removeTag(t.name);
      showTags();
    });
    list.appendChild(chip);
  });
  showView('view-tags');
}

// ===== ユーティリティ =====
function toast(msg, ms = 1800) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
function showLoading(msg = '読み込み中…') {
  document.getElementById('loading-text').textContent = msg;
  document.getElementById('loading').classList.remove('hidden');
}
function hideLoading() {
  document.getElementById('loading').classList.add('hidden');
}
function formatTs(ts) {
  const d = new Date(ts);
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`;
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
