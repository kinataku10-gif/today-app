'use strict';

// この2行は release.js が書き換える。手では直さない。
const VERSION = 'app-11';
const HASHES = {
  "index.html": "7ce9186da834e2d3b65e430910700c60860f270bb69c74cf66c9a915d5898971",
  "style.css": "e9c2f1bc1c15cf74d399285511750accadf40313a55d3eeb010f5b4f24b26abb",
  "parse.js": "6a5d0b3e2888c3a2f22cc7ef8a5e3f893b7506a588cb455c249d0644c2da4134",
  "words.js": "a280e7888c3d368aab8a387a6e3c252c3ada183bfeee4e6040ec85b20aba8c0f",
  "backup.js": "ddeba1a1ef6324d4710baf339b7135e6b9f77cc275617b4b3f47b2ee1e7a2371",
  "numbers.js": "4b258792bac057c8df0d129c81a7f8e938dd2dab9480609874c1c9cb505eb34d",
  "weight.js": "0355aa31172135ef64b75aeaf9e06f1c1db40e04a5e707d561779c97a3a35f18",
  "app.js": "6a3341bd46387e2aa91b2cef242e7f895e84414e4c66e63b7b12a8fd4da3ae44",
  "work.js": "0d89e4b978ef7e52e1bd25c0c16452545a15d2bc738aad479dc80ede932d7dab",
  "people.js": "deca1845cb1b591628a23e91be9c4ba313afafd8235f7614da86b8736d36f507",
  "own.js": "d7fabf6e64f91966f7b34a0dfef026776a1b6557051bb9b49d5f7ac383dfa2ac",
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
