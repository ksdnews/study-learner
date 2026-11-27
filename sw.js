/* 공부 학습기 웹 — 인터넷이 없어도 열리게 (앱 파일 보관) */
const VERSION = 'v1.0.2';
const CORE = [
  './', 'index.html', 'app.css', 'icons.css', 'manifest.webmanifest',
  'js/db.js', 'js/model.js', 'js/ui.js', 'js/board.js', 'js/pdfwork.js', 'js/backup.js', 'js/quiz.js', 'js/app.js',
  'app.css?v=1.0.2', 'icons.css?v=1.0.2',
  'lib/pdfjs/pdf.min.js', 'lib/pdfjs/pdf.worker.min.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 앱 파일: 인터넷이 되면 새 버전, 안 되면 보관본 / pdf.js 글꼴·문자표: 보관본 우선
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const isLib = url.pathname.includes('/lib/');
  if (isLib) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    })));
    return;
  }
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => {
    const copy = res.clone();
    caches.open(VERSION).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))));
});
