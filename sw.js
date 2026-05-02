/* Service Worker - 暗記マーカー PWA
 * 完全オフライン対応:
 *   - すべての静的アセットを install で precache
 *   - HTML が ?v=xxx クエリ付きで JS/CSS を読み込んでも cache hit するように
 *     caches.match() に ignoreSearch を指定
 *   - PDF.js の CDN ファイルも初回オンライン時に取得して以降オフライン動作可
 */
const VERSION = 'v1.0.0';
const STATIC_CACHE = `memorize-static-${VERSION}`;
const RUNTIME_CACHE = `memorize-runtime-${VERSION}`;

const STATIC_ASSETS = [
  './',
  './index.html',
  './app.html',
  './manifest.webmanifest',
  './css/landing.css',
  './css/app.css',
  './js/db.js',
  './js/marker.js',
  './js/pdf-loader.js',
  './js/library.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

// PDF.js を最初のオンライン時にキャッシュ (オフラインでも PDF を扱えるように)
const PDFJS_URLS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.min.mjs',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.worker.min.mjs'
];

// caches.match のオプション: クエリ文字列と Vary を無視する
//   → ?v=1.0.0 のような cache busting でも 1 つのキャッシュエントリに当たる
const MATCH_OPTS = { ignoreSearch: true, ignoreVary: true };

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    // no-cache でブラウザ HTTP キャッシュを迂回し、確実に最新を取得
    await Promise.all(STATIC_ASSETS.map(async (url) => {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res && (res.ok || res.type === 'opaque')) {
          await cache.put(url, res);
        }
      } catch (e) {
        console.warn('SW: precache failed', url, e);
      }
    }));
    // PDF.js (任意 - オフライン時は失敗してOK)
    await Promise.all(PDFJS_URLS.map(async (url) => {
      try {
        const res = await fetch(url, { cache: 'no-cache', mode: 'cors' });
        if (res && res.ok) await cache.put(url, res);
      } catch { /* オフラインなら後で */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== STATIC_CACHE && k !== RUNTIME_CACHE)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch { return; }

  // chrome-extension:// など対象外スキーム
  if (!/^https?:$/.test(url.protocol)) return;

  // ----- ナビゲーション (HTML) -----
  // オフライン時の信頼性を最優先: cache-first で即時表示、裏で更新
  if (req.mode === 'navigate' || (req.destination === 'document')) {
    event.respondWith(handleNavigate(req));
    return;
  }

  // ----- 同一オリジン: cache-first (ignoreSearch) -----
  if (url.origin === self.location.origin) {
    event.respondWith(handleSameOrigin(req));
    return;
  }

  // ----- 外部 (PDF.js CDN など): cache-first (ignoreSearch) -----
  event.respondWith(handleExternal(req));
});

async function handleNavigate(req) {
  // 1) キャッシュにあれば即返す & バックグラウンド更新 (stale-while-revalidate)
  const cached = await caches.match(req, MATCH_OPTS)
              || await caches.match('./app.html', MATCH_OPTS)
              || await caches.match('./index.html', MATCH_OPTS)
              || await caches.match('./', MATCH_OPTS);
  const networkPromise = fetch(req).then(async (fresh) => {
    if (fresh && fresh.ok) {
      const c = await caches.open(STATIC_CACHE);
      c.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  }).catch(() => null);

  if (cached) {
    networkPromise.catch(() => {}); // バックグラウンド (失敗しても無視)
    return cached;
  }
  // キャッシュ無し → ネットワーク待ち
  const fresh = await networkPromise;
  if (fresh) return fresh;
  // 全て失敗 → 簡易オフラインページ
  return new Response(offlineHtml(), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

async function handleSameOrigin(req) {
  // 1) キャッシュ優先 (クエリ無視)
  const cached = await caches.match(req, MATCH_OPTS);
  if (cached) {
    // 裏で更新も試す (失敗しても無視)
    fetchAndCache(req, RUNTIME_CACHE).catch(() => {});
    return cached;
  }
  // 2) ネットワーク
  try {
    const fresh = await fetch(req);
    if (fresh && fresh.ok) {
      const c = await caches.open(RUNTIME_CACHE);
      c.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch {
    // ネットワーク失敗時のフォールバック (拡張子無視で最後の手段)
    const fallback = await caches.match(req.url.split('?')[0], MATCH_OPTS);
    if (fallback) return fallback;
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function handleExternal(req) {
  const cached = await caches.match(req, MATCH_OPTS);
  if (cached) return cached;
  try {
    const fresh = await fetch(req);
    if (fresh && (fresh.ok || fresh.type === 'opaque')) {
      const c = await caches.open(RUNTIME_CACHE);
      c.put(req, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function fetchAndCache(req, cacheName) {
  const fresh = await fetch(req);
  if (fresh && fresh.ok) {
    const c = await caches.open(cacheName);
    await c.put(req, fresh.clone());
  }
  return fresh;
}

function offlineHtml() {
  return `<!doctype html><html lang="ja"><meta charset="utf-8">
<title>オフライン - 暗記マーカー</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>
body{font-family:-apple-system,system-ui,sans-serif;margin:0;background:#0f172a;color:#f1f5f9;min-height:100vh;
display:flex;align-items:center;justify-content:center;padding:2rem;text-align:center}
h1{margin:0 0 .5rem}
a{color:#fbbf24}
</style>
<h1>📡 オフライン</h1>
<p>キャッシュからページを読み込めませんでした。<br>
一度オンラインで <a href="./app.html">アプリを開く</a> と、以後オフラインでも使えるようになります。</p>`;
}

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
