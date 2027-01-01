'use strict';

// 公開する前に「node release.js 版の番号」を実行する。
// 画面に出す版の番号と、sw.js の版とファイルの一覧をそろえる。
const fs = require('fs');
const { createHash } = require('crypto');

const FILES = ['index.html', 'style.css', 'parse.js', 'words.js', 'backup.js', 'numbers.js', 'weight.js', 'app.js', 'work.js', 'plan.js', 'people.js', 'study.js', 'stall.js', 'own.js', 'update.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const n = process.argv[2];
if (!/^\d+$/.test(n || '')) throw new Error('版の番号を付けてください。例：node release.js 8');

process.chdir(__dirname);
const swap = (file, pattern, text) => {
  const before = fs.readFileSync(file, 'utf8');
  if (!pattern.test(before)) throw new Error(`${file} に書き換える場所がありません`);
  fs.writeFileSync(file, before.replace(pattern, () => text));
};
swap('index.html', /<footer id="version">.*<\/footer>/, `<footer id="version">版 ${n}</footer>`);
const hashes = Object.fromEntries(FILES.map(f => [f, createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
swap('sw.js', /const VERSION = .*;\nconst HASHES = \{[^}]*\};/, `const VERSION = 'app-${n}';\nconst HASHES = ${JSON.stringify(hashes, null, 2)};`);
console.log(`版 ${n}`);
