'use strict';

// この2行は release.js が書き換える。手では直さない。
const VERSION = 'app-9';
const HASHES = {
  "index.html": "c363a9d5e10e5e0d7d343ffef7bde759728f73ee946fe61668238aeef3c8a606",
  "style.css": "501936d3c73e4535432ecb269af5228205035fca3e39e246219b3da1384a09e4",
  "parse.js": "6a5d0b3e2888c3a2f22cc7ef8a5e3f893b7506a588cb455c249d0644c2da4134",
  "words.js": "a280e7888c3d368aab8a387a6e3c252c3ada183bfeee4e6040ec85b20aba8c0f",
  "backup.js": "ddeba1a1ef6324d4710baf339b7135e6b9f77cc275617b4b3f47b2ee1e7a2371",
  "numbers.js": "4b258792bac057c8df0d129c81a7f8e938dd2dab9480609874c1c9cb505eb34d",
  "weight.js": "ef36413cc04adafa65b65c4c092d7d3620adcdbc926981f2a97b16e8ab13405f",
  "app.js": "cacafb414c8833b0719a89a6905e77c07689a858a7da492b3d9a1fa47275b64b",
  "work.js": "8345310ce4421614daae022ae36dc8f21f319c00b286fd7c31c362ad6b006e2b",
  "own.js": "99cafaca2c0598b8ac9b24f3b749448278ff91418efee6006003f8bab482c5eb",
  "update.js": "b173ecaf79e07949082dc12e00dc1f2af14bf3b6c1e78a5014cfabf3fa1c357c",
  "manifest.webmanifest": "b1246567a6ac7f6cdc686f2aeb8b3bb08abf448723968c2327f0a9699a3bd00c",
  "icon-180.png": "04a6f87b3099c83e779744253261007635ed7fd0d2d557a69e3e188844db0965",
  "icon-192.png": "73fbcf336ed9ce08cb26cff9f41354bd6d433fd58f2f5e3c6f72b8155a9729f1",
  "icon-512.png": "2db5b0567c81b3e411bd685748922d14f00ac1320a252a8e00de3da082dfde6c"
};

const hex = buffer => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');

// 配信の途中で古いファイルが混ざると画面が壊れるため、中身がこの版のものと一致したときだけ保存する。
// 1つでも合わなければ今の版のまま動かし、次に開いたときにやり直す。
async function save(cache, name) {
  const res = await fetch(`${name}?v=${VERSION}`, { cache: 'reload' });
  const body = await res.clone().arrayBuffer();
  if (!res.ok || hex(await crypto.subtle.digest('SHA-256', body)) !== HASHES[name]) throw new Error(`${name} がこの版のものではありません`);
  await cache.put(name, res);
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => Promise.all(Object.keys(HASHES).map(name => save(c, name))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter(k => k !== VERSION);
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
    // 版7までの画面には、自分で新しい版に切り替わる仕組みがない。ここから1回だけ開き直す。
    if (old.some(k => /^app-[1-7]$/.test(k))) {
      const pages = await self.clients.matchAll({ type: 'window' });
      // 開き直しはこの処理が終わってから進むので、待たない。
      for (const page of pages) page.navigate(page.url).catch(() => {});
    }
  })());
});

// 保存済みのファイルを返す。iPhoneが保存分を消していたときだけ、自分の置き場所から取り直す。
self.addEventListener('fetch', e => {
  const base = new URL('./', self.location).href;
  const name = e.request.url.split(/[?#]/)[0].replace(base, '') || 'index.html';
  e.respondWith((async () => {
    const hit = await (await caches.open(VERSION)).match(name);
    if (hit) return hit;
    return HASHES[name] ? fetch(name, { cache: 'reload' }) : Response.error();
  })());
});
