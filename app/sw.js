// Service worker simples: guarda os arquivos do app para abrir rápido.
// Sempre tenta a rede primeiro (para pegar atualizações) e usa o cache
// só se estiver sem internet. Dados do Supabase nunca são guardados aqui.
const CACHE = 'home-analysis-v22';
const ARQUIVOS = ['./', 'index.html', 'styles.css', 'app.js', 'plantas.js', 'graficos.js', 'ciencia.js', 'previsao.js', 'config.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'img/sos.webp'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // no-cache: sempre confere com o servidor se há versão nova
  // (o GitHub Pages pede para o celular guardar os arquivos por 10 min).
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((resp) => {
        const copia = resp.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copia));
        return resp;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});
