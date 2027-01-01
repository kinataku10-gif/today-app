'use strict';

// この2行は release.js が書き換える。手では直さない。
const VERSION = 'app-22';
const HASHES = {
  "index.html": "cd957c1fd6e3dac071b8f2dc6285b07e0d8fd4b23b8bb1b36cd642540f3ce145",
  "style.css": "4dc258ffe7a7dd1e576b80d605bf221ae414d878574e90d554264640a2a50933",
  "parse.js": "8236e7ea9a7ba5e54431becdd1d02847c586e1b3817888c13ef1b03efd57ab62",
  "words.js": "a280e7888c3d368aab8a387a6e3c252c3ada183bfeee4e6040ec85b20aba8c0f",
  "backup.js": "ddeba1a1ef6324d4710baf339b7135e6b9f77cc275617b4b3f47b2ee1e7a2371",
  "numbers.js": "f6b0ed01e593681fd8c0591064f5c789c7b201dfcdfade6974adbe248d41f64f",
  "weight.js": "560461ebe9708759d89868750ab9729c394f2edb44e48b139ff932a08130599c",
  "app.js": "8b9cd94d680f0c0ad81543d633c190594e3626690979b17c5fcabc5e76cfa0fa",
  "work.js": "9a9f68b49bb499ea64edd45f1ae6a0b758d2dfa6b998dc383292ee004d4faf5a",
  "plan.js": "0582396d229c8cafcf565a03f133ae3d3e753e10c32198eb5c8340cf433f15c3",
  "people.js": "11f23956245d67403aa9e591fdcffd2830bc63b2aa1638080e3acfeedc05d08a",
  "study.js": "e69c1e9e7de6f0433688cbe6986b1f6ca184cd0ad455285314540ec6ee255795",
  "stall.js": "969b41fe229c11d52c69a9ee62c9f8fd484bbd7a6fb8ffb6439a119275aa258c",
  "own.js": "8d6a480dc0d1368da3333d87a90e47b3374e97c4b52b07bf9074401e09a9f520",
  "update.js": "49299621b6a230e224ef3253f61e6dedebd8428c3950061dd6b80a2c5d641c25",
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
