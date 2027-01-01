'use strict';

// この2行は release.js が書き換える。手では直さない。
const VERSION = 'app-21';
const HASHES = {
  "index.html": "534fb9a326ca9b1addc8277b75046d4f7248d9a30ee91e1673a1199c6493c82a",
  "style.css": "4dc258ffe7a7dd1e576b80d605bf221ae414d878574e90d554264640a2a50933",
  "parse.js": "8236e7ea9a7ba5e54431becdd1d02847c586e1b3817888c13ef1b03efd57ab62",
  "words.js": "a280e7888c3d368aab8a387a6e3c252c3ada183bfeee4e6040ec85b20aba8c0f",
  "backup.js": "ddeba1a1ef6324d4710baf339b7135e6b9f77cc275617b4b3f47b2ee1e7a2371",
  "numbers.js": "f6b0ed01e593681fd8c0591064f5c789c7b201dfcdfade6974adbe248d41f64f",
  "weight.js": "560461ebe9708759d89868750ab9729c394f2edb44e48b139ff932a08130599c",
  "app.js": "fb1dce2f6e7e246f128191db20154df3957d51700550a084a1dbe9965cb99640",
  "work.js": "6ad1e9c122b516c7a3b0aab88243d02df9b56db3b9e9b8ecb239866c758132f6",
  "plan.js": "fdc2e10a5e7e488daaefa9870dab8dbcd5a8185f64366dd3091361f2a0db3c6d",
  "people.js": "f06514dcf7471c7573e4369a144201081b24adde7e7c404babc638e90a45709c",
  "study.js": "e69c1e9e7de6f0433688cbe6986b1f6ca184cd0ad455285314540ec6ee255795",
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
