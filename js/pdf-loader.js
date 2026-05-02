/* PDF.js を CDN から動的ロードして window.MemorizePDF として公開
 * Service Worker が CDN レスポンスをキャッシュするためオフラインでも動く（一度オンラインで開く必要あり）。
 */
const PDFJS_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379';
const PDFJS_MJS = `${PDFJS_BASE}/pdf.min.mjs`;
const PDFJS_WORKER = `${PDFJS_BASE}/pdf.worker.min.mjs`;

let _pdfjs = null;
let _loading = null;

async function loadPdfJs() {
  if (_pdfjs) return _pdfjs;
  if (_loading) return _loading;
  _loading = (async () => {
    try {
      const mod = await import(PDFJS_MJS);
      mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      _pdfjs = mod;
      return mod;
    } catch (e) {
      console.error('PDF.js のロードに失敗しました', e);
      throw new Error('PDFを開くにはインターネット接続が必要な場合があります（初回のみ）');
    }
  })();
  return _loading;
}

/** PDF Blob を読み込み、ページ数を返す */
export async function openPdf(blob) {
  const pdfjs = await loadPdfJs();
  const buf = await blob.arrayBuffer();
  const task = pdfjs.getDocument({ data: buf });
  const doc = await task.promise;
  return doc;
}

/** 指定ページを canvas に描画して返す */
export async function renderPdfPage(doc, pageNum, scale = 2) {
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

/** PDF の最初のページからサムネイルを生成 */
export async function makeThumbFromPdf(blob, maxSize = 320) {
  const doc = await openPdf(blob);
  const page = await doc.getPage(1);
  const v = page.getViewport({ scale: 1 });
  const s = Math.min(maxSize / v.width, maxSize / v.height);
  const viewport = page.getViewport({ scale: s });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.7);
}

/** 画像 Blob からサムネイルを生成 */
export async function makeThumbFromImage(blob, maxSize = 320) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const s = Math.min(maxSize / img.naturalWidth, maxSize / img.naturalHeight, 1);
    const w = Math.floor(img.naturalWidth * s);
    const h = Math.floor(img.naturalHeight * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.7);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}
