'use strict';

const $ = id => document.getElementById(id);

const PROMPT = `次の4つを順に行うショートカットを作ってください。
1. 「テキストを音声入力」で、日本語で話した内容を受け取る。
2. 「モデルを使用」で、オンデバイスのモデルに、下の「指示文」と1の結果をつなげて渡す。クラウドやChatGPTは使わない。
3. モデルの返答を「クリップボードにコピー」する。
4. モデルの返答を表示する。

指示文:
次の「話した内容」を、用件ごとに1行へ分けてください。
各行は「種類|区分|内容|期限」の形だけで書き、説明や前置きは書かないでください。
種類は、タスク、予定、メモのどれか。
区分は、本業、法人、個人、不明のどれか。
期限は、話に出た言い方をそのまま書く。日付の計算はしない。なければ「なし」。
話していないことは足さないでください。

例
話した内容: 法人の請求書を金曜までに送る。来週火曜の15時に本業の打ち合わせ。
タスク|法人|請求書を送る|金曜まで
予定|本業|打ち合わせ|来週火曜の15時

話した内容: （ここに1の結果を入れる）`;

const SAMPLE = `タスク|本業|A案件の見積もりを出す|今日中
予定|本業|B案件の打ち合わせ|明日の15時
タスク|法人|サンプル商事へ請求書を送る|3日後
タスク|個人|問題集を1章進める|そのうち
メモ|法人|C案件は次回に価格の話をする|なし`;

// ---- 保存（iPhoneの中のIndexedDBだけを使う） ----
const opened = new Promise((resolve, reject) => {
  const req = indexedDB.open('jibun-proto', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('items', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function store(mode, run) {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', mode);
    const req = run(tx.objectStore('items'));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

// ---- 表示の部品 ----
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}

const guard = fn => async (...args) => {
  try {
    await fn(...args);
  } catch (e) {
    toast(`うまくいきませんでした（${e.name || 'エラー'}）`);
  }
};

const shortDate = s => {
  const [y, m, d] = s.split('-').map(Number);
  return `${m}/${d}（${'日月火水木金土'[new Date(y, m - 1, d).getDay()]}）`;
};

// ---- 今日の一覧 ----
function row(item) {
  const today = Parse.iso(new Date());
  const late = item.due && item.due < today && !item.done;
  const when = [item.due && shortDate(item.due), item.time, late && '期限を過ぎています'].filter(Boolean).join(' ');
  const body = el('span', { className: 'body' }, el('span', { className: 'title', textContent: item.title }));
  const meta = [item.area, item.kind === '予定' ? '予定' : '', when].filter(Boolean).join('・');
  if (meta) body.append(el('span', { className: late ? 'meta late' : 'meta', textContent: meta }));

  if (item.kind === 'メモ') return el('div', { className: 'item' }, body);
  const box = el('input', { type: 'checkbox', checked: item.done });
  box.addEventListener('change', guard(async () => {
    await store('readwrite', s => s.put({ ...item, done: box.checked }));
    await render();
  }));
  return el('label', { className: item.done ? 'item done' : 'item' }, box, body);
}

async function render() {
  const now = new Date();
  const today = Parse.iso(now);
  const soon = Parse.iso(Parse.addDays(now, 7));
  $('date').textContent = `${now.getMonth() + 1}月${now.getDate()}日（${'日月火水木金土'[now.getDay()]}）`;

  const items = (await store('readonly', s => s.getAll()))
    .sort((a, b) => a.done - b.done
      || (a.due || '9999').localeCompare(b.due || '9999')
      || (a.time || '99').localeCompare(b.time || '99'));
  const todo = items.filter(i => i.kind !== 'メモ');
  const groups = [
    ['今日', todo.filter(i => i.due && i.due <= today && !(i.done && i.due < today)), '今日の用件はありません。'],
    ['7日以内', todo.filter(i => i.due > today && i.due <= soon)],
    ['それ以降・期限なし', todo.filter(i => !i.due || i.due > soon)],
    ['メモ', items.filter(i => i.kind === 'メモ')],
  ];
  $('lists').replaceChildren(...groups
    .filter(([, list, empty]) => list.length || empty)
    .map(([name, list, empty]) => el('section', {},
      el('h2', { textContent: name }),
      ...(list.length ? list.map(row) : [el('p', { className: 'hint', textContent: empty })]))));
}

// ---- 取り込みと確認 ----
let draft = [];

function select(label, options, value, onChange) {
  const s = el('select', { ariaLabel: label }, ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
  s.value = value;
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function input(label, type, value, onChange) {
  const i = el('input', { type, value, ariaLabel: label });
  i.addEventListener('input', () => onChange(i.value));
  return i;
}

function review(text) {
  draft = Parse.lines(text);
  if (!draft.length) return toast('文字が入っていません');
  $('add').hidden = true;
  $('settings').hidden = true;
  $('review-list').replaceChildren(...draft.map(d => {
    const card = el('div', { className: d.unsure ? 'card unsure' : 'card' },
      input('内容', 'text', d.title, v => { d.title = v; }),
      el('div', { className: 'fields' },
        select('種類', Parse.KINDS.map(k => [k, k]), d.kind, v => { d.kind = v; }),
        select('区分', [['', '区分なし'], ...Parse.AREAS.map(a => [a, a])], d.area, v => { d.area = v; }),
        input('日付', 'date', d.due, v => { d.due = v; }),
        input('時刻', 'time', d.time, v => { d.time = v; })));
    if (d.said) card.append(el('p', { className: 'hint', textContent: `話した言い方：${d.said}` }));
    if (d.unsure) {
      card.append(el('p', {
        className: 'warn',
        textContent: d.said && !d.due ? '日付を読み取れませんでした。必要なら選んでください。' : '決まった形で届きませんでした。内容を確認してください。',
      }));
    }
    const drop = el('button', { type: 'button', className: 'quiet', textContent: 'この行を外す' });
    drop.addEventListener('click', () => { draft = draft.filter(x => x !== d); card.remove(); });
    card.append(drop);
    return card;
  }));
  $('review').hidden = false;
  $('review').scrollIntoView();
}

$('open-add').addEventListener('click', () => {
  $('settings').hidden = true;
  $('review').hidden = true;
  $('paste-note').textContent = '';
  $('add').hidden = false;
  scrollTo(0, 0);
  $('add-text').focus();
});
$('add-go').addEventListener('click', () => review($('add-text').value));
$('add-cancel').addEventListener('click', () => { $('add').hidden = true; });
$('paste').addEventListener('click', async () => {
  $('paste-note').textContent = '「ペースト」と出たら、それを押してください。';
  try {
    $('add-text').value = await navigator.clipboard.readText();
    $('paste-note').textContent = $('add-text').value ? '' : 'コピーされた文字がありませんでした。';
  } catch {
    $('paste-note').textContent = '読めませんでした。もう一度押して、出てきた「ペースト」を押すか、上の欄を長押しして貼り付けてください。';
  }
});
$('cancel').addEventListener('click', () => { draft = []; $('review').hidden = true; $('add').hidden = false; });
$('save').addEventListener('click', guard(async () => {
  const items = draft.filter(d => d.title.trim());
  await store('readwrite', s => {
    for (const { kind, area, title, due, time } of items) {
      s.put({ id: crypto.randomUUID(), kind, area, title: title.trim(), due, time, done: false, createdAt: Date.now() });
    }
  });
  draft = [];
  $('add-text').value = '';
  $('review').hidden = true;
  await render();
  await checks();
  toast(`${items.length}件を保存しました`);
}));

// ---- 設定と確認 ----
function showNet() {
  $('net').textContent = navigator.onLine ? '通信あり' : '通信なしで動作中';
}

async function checks() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const ready = Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);
  const kept = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const count = await store('readonly', s => s.count());
  const rows = [
    ['ホーム画面から起動', standalone ? 'はい' : 'いいえ（Safariで開いています）'],
    ['通信なしで開く準備', ready ? 'できています' : 'まだです。一度閉じて開き直してください'],
    ['データを消えにくくする設定', kept ? '有効' : '未許可'],
    ['保存している件数', `${count}件`],
  ];
  $('checks').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
}

$('prompt').value = PROMPT;
$('open-settings').addEventListener('click', guard(async () => {
  await checks();
  $('settings').hidden = !$('settings').hidden;
  if (!$('settings').hidden) $('settings').scrollIntoView();
}));
$('copy-prompt').addEventListener('click', guard(async () => {
  await navigator.clipboard.writeText(PROMPT);
  toast('作り方の文をコピーしました');
}));
$('sample').addEventListener('click', () => review(SAMPLE));

// ---- 控え ----
// 共有画面はボタンを押した直後にしか開けないため、作成と送信を分ける。
let backupFile = null;
$('make').addEventListener('click', guard(async () => {
  const password = $('pass').value;
  if (password.length < 8) return toast('パスワードは8文字以上にしてください');
  if (password !== $('pass2').value) return toast('2つのパスワードが違います');
  const items = await store('readonly', s => s.getAll());
  const text = await Backup.seal(items, password);
  backupFile = new File([text], `jibun-${Parse.iso(new Date())}.json`, { type: 'application/json' });
  $('pass').value = $('pass2').value = '';
  $('send').hidden = false;
  toast(`${items.length}件の控えを作りました`);
}));
$('send').addEventListener('click', guard(async () => {
  if (navigator.canShare && navigator.canShare({ files: [backupFile] })) {
    try {
      await navigator.share({ files: [backupFile] });
    } catch (e) {
      if (e.name !== 'AbortError') throw e;
    }
    return;
  }
  const url = URL.createObjectURL(backupFile);
  el('a', { href: url, download: backupFile.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}));
$('restore').addEventListener('click', async () => {
  const file = $('file').files[0];
  if (!file) return toast('控えのファイルを選んでください');
  try {
    const items = await Backup.open(await file.text(), $('file-pass').value);
    const have = new Set(await store('readonly', s => s.getAllKeys()));
    const fresh = items.filter(i => !have.has(i.id));
    await store('readwrite', s => { for (const i of fresh) s.put(i); });
    $('file').value = $('file-pass').value = '';
    await render();
    await checks();
    toast(`${fresh.length}件を加えました`);
  } catch (e) {
    toast(e.message);
  }
});

// 2回押したときだけ消す。
let wipeArmed = false;
$('wipe').addEventListener('click', guard(async () => {
  if (!wipeArmed) {
    wipeArmed = true;
    $('wipe').textContent = 'もう一度押すとすべて消えます';
    setTimeout(() => { wipeArmed = false; $('wipe').textContent = 'すべて消す'; }, 4000);
    return;
  }
  await store('readwrite', s => s.clear());
  await render();
  await checks();
  toast('すべて消しました');
}));

// ---- 起動 ----
addEventListener('online', showNet);
addEventListener('offline', showNet);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { showNet(); guard(render)(); } });
showNet();
guard(async () => {
  await render();
  if ('serviceWorker' in navigator) await navigator.serviceWorker.register('sw.js');
  if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
})();
