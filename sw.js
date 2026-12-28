'use strict';

// ファイルを変えたら VERSION も変える。
const VERSION = 'app-7';
const FILES = ['./', 'index.html', 'style.css', 'parse.js', 'words.js', 'backup.js', 'numbers.js', 'app.js', 'work.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 保存済みのファイルだけを返し、それ以外の通信はしない。
self.addEventListener('fetch', e => {
  e.respondWith(caches.open(VERSION)
    .then(c => c.match(e.request, { ignoreSearch: true }))
    .then(hit => hit || Response.error()));
});
