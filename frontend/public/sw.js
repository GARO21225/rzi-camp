// RZI Camp — Service Worker minimal et prudent.
//
// Portée volontairement limitée pour ne jamais recréer le bug qui avait conduit
// à l'ajout (puis le retrait incomplet) d'un script de désinstallation dans
// index.html : ce SW ne met en cache QUE les assets statiques immuables
// (JS/CSS buildés par Vite, qui ont un hash dans leur nom de fichier — donc
// jamais de "vieille version qui ne se met pas à jour"). Il ne cache JAMAIS
// les appels /api/, qui doivent toujours aller chercher des données fraîches
// ou échouer franchement (la queue offline applicative dans useOffline.js
// gère déjà la résilience réseau pour les données, ce n'est pas le rôle de
// ce service worker).

const CACHE_NAME = 'rzi-camp-static-v2'   // v2 : vide les caches remplis par l'ancienne règle
const MAX_FICHIERS = 150

// Chaque déploiement ajoute de nouveaux fichiers /assets/ : sans ménage, le cache grossissait à vie
// sur chaque téléphone. On garde les MAX_FICHIERS derniers (ordre d'ajout).
function elaguer(cache) {
  return cache.keys().then((cles) => Promise.all(cles.slice(0, Math.max(0, cles.length - MAX_FICHIERS)).map((c) => cache.delete(c))))
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))
      )
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)

  // Ne jamais intercepter les appels API — toujours réseau direct.
  if (url.pathname.startsWith('/api/')) return

  // Ne mettre en cache QUE les fichiers buildés par Vite (/assets/…, nom avec empreinte = immuables).
  // Avant (04/12/2026) : tout .png/.svg aussi (logo, icônes…) → jamais remis à jour une fois en cache.
  if (event.request.method !== 'GET') return
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/assets/')) return
  // Vidéos : lues par morceaux (réponses 206), que le cache du navigateur refuse d'enregistrer.
  if (url.pathname.endsWith('.mp4')) return

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached
      return fetch(event.request).then((response) => {
        if (response.ok) {
          const clone = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone).then(() => elaguer(cache)))
        }
        return response
      }).catch(() => cached)
    })
  )
})

// Permet à App.jsx de déclencher une vérification immédiate au retour réseau
// (voir window.addEventListener('online', ...) dans App.jsx) sans attendre
// un cycle de fetch naturel.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SYNC_NOW') {
    // Pas d'action serveur ici — la synchronisation réelle des données reste
    // gérée par useOffline.js côté application, ce SW ne fait que l'assets cache.
  }
})

// ── Web Push : notification système (son + vibration) même application fermée ──
self.addEventListener('push', (event) => {
  let d = {}
  try { d = event.data ? event.data.json() : {} } catch { d = { titre: 'RZI Camp', corps: event.data ? event.data.text() : '' } }
  const urgent = !!d.urgent
  event.waitUntil((async () => {
    await self.registration.showNotification(d.titre || 'RZI Camp', {
      body: d.corps || '',
      icon: '/logo192.png',
      badge: '/logo192.png',
      tag: d.tag || undefined,
      renotify: !!d.tag,
      requireInteraction: urgent,                 // une alerte reste affichée jusqu'à action
      vibrate: urgent ? [400, 150, 400, 150, 800] : [200, 100, 200],
      data: { url: d.url || '/' },
    })
    // Application ouverte : prévient la page pour déclencher la sirène / bip interne aussi.
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    fenetres.forEach(c => c.postMessage({ type: 'PUSH_RECU', urgent }))
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil((async () => {
    const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of fenetres) { if ('focus' in c) { await c.focus(); return } }
    await self.clients.openWindow(url)
  })())
})
