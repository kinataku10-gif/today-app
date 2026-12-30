'use strict';

// この2行は release.js が書き換える。手では直さない。
const VERSION = 'app-18';
const HASHES = {
  "index.html": "f7adfe600e91bfe82f050a3c55b198c799b31be27fc438647e061b413fb8f4cb",
  "style.css": "f71d059ede4dbf890e54b28ac459461b3d7277db6aa60e8a27c18d19bb2c8b80",
  "parse.js": "8236e7ea9a7ba5e54431becdd1d02847c586e1b3817888c13ef1b03efd57ab62",
  "words.js": "a280e7888c3d368aab8a387a6e3c252c3ada183bfeee4e6040ec85b20aba8c0f",
  "backup.js": "ddeba1a1ef6324d4710baf339b7135e6b9f77cc275617b4b3f47b2ee1e7a2371",
  "numbers.js": "4b258792bac057c8df0d129c81a7f8e938dd2dab9480609874c1c9cb505eb34d",
  "weight.js": "560461ebe9708759d89868750ab9729c394f2edb44e48b139ff932a08130599c",
  "app.js": "5f9c38a5ac826df423a62f3db0063ec53a0a37c9918dfd42af7564c8c80cad12",
  "work.js": "94eab4fc1e3940a3af5d30c17e6255466a8fa7d5c339d6a7045e0e350109e847",
  "plan.js": "7186051cf82a71b09fe6185737791cff22f245e7d16c90706d5ad177bb8ba614",
  "people.js": "deca1845cb1b591628a23e91be9c4ba313afafd8235f7614da86b8736d36f507",
  "study.js": "b36b7928abcf35a09355b7f9902dfb7d309b4973b3ba0830b5190591954facee",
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
