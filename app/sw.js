// Service worker: guarda os arquivos do app para abrir rápido e recebe os
// avisos no celular (Web Push).
// Arquivos: sempre tenta a rede primeiro (para pegar atualizações) e usa o
// cache só se estiver sem internet. Dados do Supabase nunca são guardados aqui.
const CACHE = 'home-analysis-v27';
const CONTADOR = 'home-analysis-contador';   // quantos avisos não lidos (o app grava; cada aviso soma 1)
const ARQUIVOS = ['./', 'index.html', 'styles.css', 'app.js', 'plantas.js', 'graficos.js', 'ciencia.js', 'previsao.js',
  'estacao.js', 'vigia.js', 'avisos.js', 'atmosfera.js', 'guarda_chuva.js', 'config.js', 'manifest.webmanifest',
  'aovivo.js', 'montagem.js', 'wifi.js', 'radio.js', 'ar.js', 'qualidade_ar.js', 'relatorio.js', 'resumo.js', 'alertas.js', 'facil.js', 'sos.js', 'fontes.js', 'plano.js',
  'oficiais.js', 'comparar.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/badge-96.png', 'img/sos.webp'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE && n !== CONTADOR).map((n) => caches.delete(n))))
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

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------
const ROTA = /^#\/[a-z0-9/_-]*$/;

// Texto do aviso (JSON da função "notificar") → título e opções da notificação.
function montarAviso(dados) {
  const d = dados && typeof dados === 'object' ? dados : {};
  const url = typeof d.url === 'string' && ROTA.test(d.url) ? d.url : '#/inicio';
  const opcoes = {
    body: typeof d.corpo === 'string' ? d.corpo : '',
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
    data: { url, id: d.id ?? null },
    timestamp: Date.parse(d.criada_em) || Date.now(),
    requireInteraction: Boolean(d.urgente),          // SOS fica na tela até alguém tocar
  };
  if (typeof d.tag === 'string' && d.tag) {
    opcoes.tag = d.tag;                               // aviso novo com a mesma tag substitui o antigo
    opcoes.renotify = true;
  }
  if (d.urgente) opcoes.vibrate = [400, 150, 400, 150, 800];
  return { titulo: typeof d.titulo === 'string' && d.titulo ? d.titulo : 'Home Analysis', opcoes };
}

self.addEventListener('push', (e) => {
  let dados = {};
  try {
    dados = e.data ? e.data.json() : {};
  } catch {
    dados = { titulo: 'Home Analysis', corpo: e.data ? e.data.text() : '' };
  }
  const { titulo, opcoes } = montarAviso(dados);
  e.waitUntil(Promise.all([self.registration.showNotification(titulo, opcoes), somarNoIcone()]));
});

// Número no ícone do app: parte do que o app gravou da última vez e soma 1 a
// cada aviso que chega; quando o app abre, ele põe o número certo de novo.
async function somarNoIcone() {
  if (!self.navigator || !self.navigator.setAppBadge) return;
  try {
    const c = await caches.open(CONTADOR);
    const r = await c.match('nao-lidos');
    const n = (r ? Number(await r.text()) || 0 : 0) + 1;
    await c.put('nao-lidos', new Response(String(n)));
    await self.navigator.setAppBadge(n);
  } catch { /* sem número no ícone, tudo bem */ }
}

// Tocou no aviso: abre o app na tela do aviso (ou traz o app aberto para a frente).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data && ROTA.test(e.notification.data.url || '') ? e.notification.data.url : '#/inicio';
  const destino = new URL(`./${url}`, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    for (const j of janelas) {
      if (new URL(j.url).origin === self.location.origin && 'focus' in j) {
        j.postMessage({ tipo: 'abrir', url });
        return j.focus();
      }
    }
    return self.clients.openWindow(destino);
  }));
});
