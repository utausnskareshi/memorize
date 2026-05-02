/* ライブラリ画面 (一覧/追加/削除/検索/タグ) */
import { makeThumbFromPdf, makeThumbFromImage, openPdf } from './pdf-loader.js';

const DB = window.MemorizeDB;

/** sortIndex の取得（旧データ互換）: 未設定なら createdAt をフォールバック */
function sortKey(m) {
  if (typeof m.sortIndex === 'number') return m.sortIndex;
  return m.createdAt || 0;
}

export async function renderLibrary(filterText = '', filterTag = '') {
  const grid = document.getElementById('library-grid');
  const empty = document.getElementById('empty-hint');
  const items = await DB.listMaterials();
  // 全件を sortIndex DESC で並べる (新しいものが先頭、手動並び替え時は順序が固定される)
  const ordered = items.slice().sort((a, b) => sortKey(b) - sortKey(a));

  let list = ordered;
  if (filterText) {
    const q = filterText.toLowerCase();
    list = list.filter((m) =>
      (m.title || '').toLowerCase().includes(q) ||
      (m.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }
  if (filterTag) {
    list = list.filter((m) => (m.tags || []).includes(filterTag));
  }

  grid.innerHTML = '';
  if (list.length === 0) {
    empty.classList.remove('hidden');
  } else {
    empty.classList.add('hidden');
  }

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const isFirst = i === 0;
    const isLast = i === list.length - 1;
    const card = document.createElement('div');
    card.className = 'lib-card';
    card.dataset.id = m.id;
    const thumb = m.thumb
      ? `<div class="lib-thumb" style="background-image:url(${m.thumb})"></div>`
      : `<div class="lib-thumb">${m.type === 'pdf' ? '📄' : '🖼️'}</div>`;
    const tagsHtml = (m.tags || []).map((t) => `<span class="lib-tag">${escapeHtml(t)}</span>`).join('');
    card.innerHTML = `
      ${thumb}
      <button class="lib-del" type="button" aria-label="削除">×</button>
      <div class="lib-meta">
        <div class="lib-title">${escapeHtml(m.title || '無題')}</div>
        <div class="lib-sub">
          ${m.type === 'pdf' ? `📄 ${m.pages || 1}p` : '🖼️ 画像'}
          ${m.studyCount ? `📈 ${m.studyCount}回` : ''}
          ${m.bookmarked ? '🔖' : ''}
        </div>
        <div class="lib-sub">${tagsHtml}</div>
        <div class="lib-actions">
          <button class="lib-up"   type="button" aria-label="上へ" ${isFirst ? 'disabled' : ''}>↑</button>
          <button class="lib-down" type="button" aria-label="下へ" ${isLast  ? 'disabled' : ''}>↓</button>
        </div>
      </div>
    `;
    // カード本体をタップ → 開く
    card.addEventListener('click', (e) => {
      if (e.target.closest('.lib-del,.lib-up,.lib-down')) return;
      window.dispatchEvent(new CustomEvent('open-material', { detail: { id: m.id } }));
    });
    // 削除ボタン
    const delBtn = card.querySelector('.lib-del');
    delBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!confirm(`「${m.title || '無題'}」を削除しますか?\nこの操作は元に戻せません。`)) return;
      try {
        await DB.deleteMaterial(m.id);
        await renderLibrary(filterText, filterTag);
      } catch (err) {
        console.error(err);
        alert('削除に失敗しました: ' + (err.message || err));
      }
    });
    // 並べ替えボタン
    const upBtn = card.querySelector('.lib-up');
    const dnBtn = card.querySelector('.lib-down');
    upBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    dnBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    upBtn.addEventListener('click', async (e) => {
      e.stopPropagation(); e.preventDefault();
      await swapWithNeighbor(m.id, -1, ordered);
      await renderLibrary(filterText, filterTag);
    });
    dnBtn.addEventListener('click', async (e) => {
      e.stopPropagation(); e.preventDefault();
      await swapWithNeighbor(m.id, +1, ordered);
      await renderLibrary(filterText, filterTag);
    });
    grid.appendChild(card);
  }

  await refreshTagFilter();
}

/** sortIndex を隣接アイテムと交換して順序を入れ替える */
async function swapWithNeighbor(id, direction, ordered) {
  const idx = ordered.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const swap = ordered[idx + direction];
  if (!swap) return;
  const a = ordered[idx];
  const ka = sortKey(a), kb = sortKey(swap);
  // 旧データに sortIndex がない可能性があるので両方に書き込む
  a.sortIndex = kb;
  swap.sortIndex = ka;
  // updatedAt は触らない (順序入れ替えで「最近編集」扱いにしないため)
  await DB.updateMaterial(a, { preserveTimestamps: true });
  await DB.updateMaterial(swap, { preserveTimestamps: true });
}

async function refreshTagFilter() {
  const sel = document.getElementById('filter-tag');
  if (!sel) return;
  const tags = await DB.listTags();
  const current = sel.value;
  sel.innerHTML = '<option value="">すべてのタグ</option>' +
    tags.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('');
  sel.value = current || '';
}

/** iOS Safari の IndexedDB は File/Blob を保存すると、時間が経って
 *   再取得した際に "The object can not be found here." を投げる既知バグがある。
 *   ArrayBuffer は影響を受けないので、保存時点で File を ArrayBuffer に
 *   変換してから IDB に格納する（読み出し時は data から Blob を再構築）。 */
function fileToArrayBuffer(file) {
  // 互換性が高い FileReader を使用 (古い iOS の File.arrayBuffer は不安定)
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('読み込みに失敗しました'));
    r.readAsArrayBuffer(file);
  });
}

export async function addImageMaterial(file) {
  const title = file.name ? file.name.replace(/\.[^.]+$/, '') : `画像 ${new Date().toLocaleString()}`;
  const buffer = await fileToArrayBuffer(file);
  const mime = (file && file.type) || 'image/jpeg';
  // サムネ生成のため一時 Blob を作る (IDB には保存しない)
  const tmpBlob = new Blob([buffer], { type: mime });
  const thumb = await makeThumbFromImage(tmpBlob).catch(() => null);
  const id = await DB.addMaterial({
    title, type: 'image', mime,
    data: buffer,            // ★ ArrayBuffer で保存
    thumb, tags: [], pages: 1
  });
  return id;
}

export async function addPdfMaterial(file) {
  const title = file.name ? file.name.replace(/\.[^.]+$/, '') : `PDF ${new Date().toLocaleString()}`;
  const buffer = await fileToArrayBuffer(file);
  const mime = 'application/pdf';
  const tmpBlob = new Blob([buffer], { type: mime });
  let pages = 1, thumb = null;
  try {
    const doc = await openPdf(tmpBlob);
    pages = doc.numPages;
    thumb = await makeThumbFromPdf(tmpBlob);
  } catch (e) {
    console.warn('PDF メタ取得失敗', e);
  }
  const id = await DB.addMaterial({
    title, type: 'pdf', mime,
    data: buffer,            // ★ ArrayBuffer で保存
    thumb, tags: [], pages
  });
  return id;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
