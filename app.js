'use strict';

const $ = id => document.getElementById(id);

// 純正の「ショートカット」アプリに作るもの。指示はアプリから毎回渡すので、中身は2つの操作だけで済む。
const AI_NAME = '用件の整理';
const AI_RECIPE = `ショートカットの名前は「${AI_NAME}」。
1. ショートカットの入力として受け取ったテキストを、「モデルを使用」でオンデバイスのモデルにそのまま渡す。
2. 返ってきた文章を「クリップボードにコピー」する。コピーの設定は「ローカルのみ」をオンにして、ほかのデバイスと共有しない。
ほかの操作は入れない。クラウドのモデルやChatGPTは使わない。`;
const AI_SAMPLE = '架空商事の見積もりを金曜までに出す。来週火曜の15時に法人の内合わせ';

const aiPrompt = (text, words) => `次の「話した内容」は音声入力した文で、誤変換が混じっています。文脈から誤変換を直し、用件ごとに1行へ分けてください。
各行は「種類|区分|内容|期限」の形だけで書き、説明や前置きは書かないでください。
種類は、タスク、予定、長期、メモのどれか。
区分は、本業、法人、個人、不明のどれか。話に出ていなければ「不明」。
期限は、話に出た言い方をそのまま書く。日付の計算はしない。なければ「なし」。
話していないことは足さないでください。
${words.length ? `よく使う正しい言葉: ${words.slice(0, 50).map(w => w.word).join('、')}\n` : ''}
例
話した内容: 法人の精求書を金曜までに送る。来週火曜の15時に本業の打ち合わせ。
タスク|法人|請求書を送る|金曜まで
予定|本業|打ち合わせ|来週火曜の15時

話した内容: ${text}`;

const SAMPLE = `タスク|本業|A案件の見積もりを出す|今日中
予定|本業|B案件の打ち合わせ|明日の15時
タスク|法人|サンプル商事へ請求書を送る|3日後
タスク|個人|問題集を1章進める|そのうち
長期|本業|D案件の立ち上げ|なし
メモ|法人|C案件は次回に価格の話をする|なし`;

const RECORDS = ['projects', 'goals', 'money', 'weights', 'people', 'health', 'studies'];
// 控えに入れて、「すべて消す」で消すもの。settings には法人の決算月と体重の目標が入る。
const KEPT = [...RECORDS, 'settings'];
const WORK_AREAS = ['本業', '法人'];

// ---- 保存（iPhoneの中のIndexedDBだけを使う） ----
const opened = new Promise((resolve, reject) => {
  const req = indexedDB.open('jibun-proto', 6);
  req.onupgradeneeded = e => {
    if (e.oldVersion < 1) req.result.createObjectStore('items', { keyPath: 'id' });
    // words: 辞書。hints: 登録の候補と、「出さない」にしたもの。
    if (e.oldVersion < 2) {
      req.result.createObjectStore('words', { keyPath: 'word' });
      req.result.createObjectStore('hints', { keyPath: 'id' });
    }
    // projects: 案件。goals: 目標の数字。money: 法人の売上と経費。settings: 法人の決算月など。
    if (e.oldVersion < 3) for (const name of ['projects', 'goals', 'money', 'settings']) req.result.createObjectStore(name, { keyPath: 'id' });
    // weights: 体重。id は日付。
    if (e.oldVersion < 4) req.result.createObjectStore('weights', { keyPath: 'id' });
    // people: 部下。面談メモなどもこの中に入れる。health: 体脂肪率、BMI、歩数。id は日付。
    if (e.oldVersion < 5) for (const name of ['people', 'health']) req.result.createObjectStore(name, { keyPath: 'id' });
    // studies: 資格の勉強。教材と勉強の記録もこの中に入れる。
    if (e.oldVersion < 6) req.result.createObjectStore('studies', { keyPath: 'id' });
  };
  req.onsuccess = () => {
    req.result.onversionchange = () => req.result.close();
    resolve(req.result);
  };
  req.onerror = () => reject(req.error);
  // 前の版の画面が別に開いていると、保存場所の更新が待たされる。
  req.onblocked = () => toast('ほかに開いているこのアプリの画面を閉じてください');
});

async function store(mode, run, name = 'items') {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = run(tx.objectStore(name));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

const allOf = name => store('readonly', s => s.getAll(), name);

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

const WEEK = '日月火水木金土';
const isLong = i => i.kind === '長期';
const isMemo = i => i.kind === 'メモ';
const put = item => store('readwrite', s => s.put(item));

const allItems = async () => (await store('readonly', s => s.getAll()))
  .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')
    || (a.time || '99').localeCompare(b.time || '99')
    || a.createdAt - b.createdAt);

// ---- 画面の切り替え ----
const VIEWS = ['today', 'work', 'project', 'person', 'report', 'ledger', 'own', 'settings', 'words', 'ai', 'add', 'review'];
let view = 'today';
let area = '本業';
let part = '用件';
let ownPart = '用件';
let projects = [];
let people = [];
let studies = [];
let stall = null; // 動きがない案件を知らせる日数
let grades = null; // 見込みA〜Dごとの進捗率
let studyLimit = null; // 1日に勉強できる上限（分）
let corp = null; // 法人の決算月、税の扱い、設立日
const projectOf = item => projects.find(p => p.id === item.project);

async function show(name) {
  view = name;
  const tab = ['project', 'person', 'report', 'ledger'].includes(name) ? 'work' : name;
  for (const v of VIEWS) $(v).hidden = v !== name;
  for (const b of document.querySelectorAll('[data-view]')) {
    if (b.dataset.view === tab && b.closest('nav')) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
  await render();
  Update.apply();
}

// 書きかけの文字や、作ったばかりの控えがある間は、新しい版への切り替えを待つ。
const TYPED = ['add-text', 'memo', 'topic', 'talk', 'word-right', 'word-wrong', 'pass', 'pass2', 'file-pass'];
Update.busyWhen(() => ['add', 'review'].includes(view) || !$('send').hidden
  || Boolean(document.querySelector('dialog[open]')) || TYPED.some(id => $(id).value.trim()));
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', () => Update.apply());

// ---- 一覧の部品 ----
function group(name, nodes, empty) {
  if (!nodes.length && !empty) return [];
  return [el('section', {}, el('h2', { textContent: name }),
    ...(nodes.length ? [el('div', { className: 'list' }, ...nodes)] : [el('p', { className: 'hint', textContent: empty })]))];
}

function line({ title, meta, late, done, check, open, sort }) {
  const text = el('button', { type: 'button', className: 'body' }, el('span', { className: 'title', textContent: title }));
  if (meta) text.append(el('span', { className: late ? 'meta late' : 'meta', textContent: meta }));
  text.addEventListener('click', open);
  const node = el('div', { className: done ? 'item done' : 'item' });
  if (check) {
    const box = el('input', { type: 'checkbox', checked: Boolean(done), ariaLabel: `${title}を完了にする` });
    box.addEventListener('change', guard(() => check(box.checked)));
    node.append(el('label', { className: 'tick' }, box));
  }
  node.append(text);
  if (!sort) return node;
  // 区分なしの用件は、一覧から1回押すだけで振り分けられるようにする。
  return el('div', { className: 'unsorted' }, node, el('div', { className: 'sorts' }, ...Parse.AREAS.map(a => {
    const b = el('button', { type: 'button', textContent: a, ariaLabel: `${title}を${a}にする` });
    b.addEventListener('click', guard(() => sort(a)));
    return b;
  })));
}

const sorter = item => async a => { await put({ ...item, area: a }); await render(); toast(`${a}にしました`); };

function row(item, { showArea = false } = {}) {
  const today = Parse.iso(new Date());
  const late = Boolean(item.due && item.due < today && !item.done);
  return line({
    title: item.title,
    late,
    done: item.done,
    meta: [
      showArea && (item.area || '区分なし'),
      view !== 'project' && projectOf(item)?.name,
      item.kind === '予定' && '予定',
      item.due && item.due !== today && shortDate(item.due),
      item.time,
      late && '期限を過ぎています',
    ].filter(Boolean).join('・'),
    check: isMemo(item) ? null : async on => {
      await put({ ...item, done: on, doneOn: on ? today : '' });
      await render();
    },
    open: () => edit(item),
    sort: !showArea && !item.area && !item.done && sorter(item),
  });
}

// 長期の仕事は「次の一歩」を1つだけ出す。終えたら次を決めてもらう。
function stepRow(item, { showArea = false } = {}) {
  const place = [showArea && (item.area || '区分なし'), view !== 'project' && projectOf(item)?.name, item.title].filter(Boolean).join('・');
  const sort = !showArea && !item.area && sorter(item);
  if (!item.next) return line({ title: '次の一歩を決める', meta: place, open: () => edit(item, 'next'), sort });
  return line({
    title: item.next,
    meta: place,
    check: async () => {
      await put({ ...item, next: '', steps: [...(item.steps || []), { text: item.next, on: Parse.iso(new Date()) }] });
      await render();
      toast('終わりました。次の一歩を決めてください');
    },
    open: () => edit(item, 'next'),
    sort,
  });
}

// ---- 今日 ----
async function renderToday(items) {
  const now = new Date();
  const today = Parse.iso(now);
  const soon = Parse.iso(Parse.addDays(now, 7));
  const live = i => !i.done || i.doneOn === today;
  const doneLast = (a, b) => Number(Boolean(a.done)) - Number(Boolean(b.done));
  const tasks = items.filter(i => i.kind === 'タスク' && live(i));
  const own = i => i.area === '個人';

  const events = items.filter(i => i.kind === '予定' && i.due === today);
  const missed = items.filter(i => i.kind === '予定' && i.due && i.due < today && !i.done);
  const work = tasks.filter(i => !own(i) && ((i.due && i.due <= today) || i.doneOn === today)).sort(doneLast);
  const near = tasks.filter(i => own(i) && ((i.due && i.due <= soon) || i.doneOn === today)).sort(doneLast);
  const long = items.filter(i => isLong(i) && !own(i) && !i.done);
  const later = items.filter(i => !own(i) && !i.done && !isLong(i) && !isMemo(i) && i.due > today && i.due <= soon).length;

  const counted = [...events, ...work, ...near.filter(i => (i.due && i.due <= today) || i.doneOn === today)];
  $('summary').textContent = counted.length
    ? `今日は${counted.length}件、うち${counted.filter(i => i.done).length}件完了`
    : '今日の用件はまだありません';

  const dueSoon = projects.filter(p => !closed(p) && p.due && p.due <= soon);
  const nodes = [
    ...group('予定', [...missed, ...events].map(i => row(i, { showArea: true }))),
    ...group('部下との面談', talksToday(today)),
    ...group('今日の仕事', work.map(i => row(i, { showArea: true })), '今日が期限の仕事はありません。'),
    ...group('期限が近い案件', dueSoon.filter(p => !ownerOf(p)).map(p => projectRow(p, { showArea: true }))),
    ...stallNodes(items, today),
    ...group('部下の期限が近い案件', dueSoon.filter(ownerOf).map(p => projectRow(p, { showArea: true }))),
    ...group('期限が近い工程', stagesSoon(today, soon)),
    ...studyToday(today),
    ...group('期限が近いプライベート', near.map(i => row(i))),
    ...group('長期の仕事の次の一歩', long.map(i => stepRow(i, { showArea: true }))),
  ];
  const unsorted = items.filter(i => !i.area && !i.done).length;
  if (unsorted) {
    const sort = el('button', { type: 'button', className: 'quiet', textContent: `区分を決めていない用件が${unsorted}件あります` });
    sort.addEventListener('click', guard(() => { area = ''; return show('work'); }));
    nodes.push(sort);
  }
  if (later) {
    const more = el('button', { type: 'button', className: 'quiet', textContent: `7日以内の仕事があと${later}件あります` });
    more.addEventListener('click', guard(() => { part = '用件'; return show('work'); }));
    nodes.push(more);
  }
  $('today-list').replaceChildren(...nodes, ...await weightPrompt());
  $('backup-note').hidden = !backupDue([...items, ...(await Promise.all(RECORDS.map(allOf))).flat()]);
  const [first] = await suggestions(items);
  $('today-hint').replaceChildren(...(first ? [hintCard(first)] : []));
}

// ---- 仕事・個人 ----
function renderArea(target, items) {
  const now = new Date();
  const today = Parse.iso(now);
  const soon = Parse.iso(Parse.addDays(now, 7));
  const dated = items.filter(i => !i.done && !isLong(i) && !isMemo(i));
  const longs = items.filter(i => isLong(i) && !i.done);
  const finished = items.filter(i => i.done).sort((a, b) => (b.doneOn || '').localeCompare(a.doneOn || '')).slice(0, 30);
  const nodes = [
    ...group('今日まで', dated.filter(i => i.due && i.due <= today).map(i => row(i))),
    ...group('7日以内', dated.filter(i => i.due > today && i.due <= soon).map(i => row(i))),
    ...group('それ以降', dated.filter(i => i.due > soon).map(i => row(i))),
    ...group('期限なし', dated.filter(i => !i.due).map(i => row(i))),
    ...group('長期', longs.map(i => stepRow(i))),
    ...group('メモ', items.filter(i => isMemo(i)).map(i => row(i))),
  ];
  if (!nodes.length) nodes.push(el('p', { className: 'hint empty', textContent: 'まだありません。下の「手で入力」か「話して追加」から入れてください。' }));
  if (finished.length) {
    nodes.push(el('details', {}, el('summary', { textContent: `終わったもの（${finished.length}件）` }),
      el('div', { className: 'list' }, ...finished.map(i => row(i)))));
  }
  target.replaceChildren(...nodes);
}

async function renderWork(items) {
  const free = items.filter(i => !i.area);
  const none = free.filter(i => !i.done).length;
  if (!free.length && !area) area = '本業';
  const tabs = [['本業', '本業'], ['法人', '法人'], ...(free.length ? [['', none ? `区分なし ${none}` : '区分なし']] : [])];
  $('areas').replaceChildren(...tabs.map(([value, name]) => {
    const b = el('button', { type: 'button', textContent: name, ariaPressed: String(area === value) });
    b.addEventListener('click', guard(async () => { area = value; await render(); }));
    return b;
  }));
  if (area === '法人' && part === '部下') part = '用件';
  $('parts').replaceChildren(...['用件', '案件', '工程表', '数字', ...(area === '法人' ? [] : ['部下'])].map(name => {
    const b = el('button', { type: 'button', textContent: name, ariaPressed: String((area ? part : '用件') === name) });
    b.addEventListener('click', guard(async () => { part = name; if (name !== '用件') area = area || '本業'; await render(); }));
    return b;
  }));
  if (area && part === '案件') return renderProjects($('work-list'));
  if (area && part === '工程表') return renderPlan($('work-list'), items);
  if (area && part === '部下') return renderPeople($('work-list'));
  if (area && part === '数字') return renderNumbers($('work-list'));
  renderArea($('work-list'), items.filter(i => (i.area || '') === area));
}

// 開いている画面に合わせて、手で入力するボタンの役割を変える。
function setAdders() {
  $('adders').hidden = ['person', 'report', 'ledger', 'add', 'review', 'settings', 'words', 'ai'].includes(view);
  const inWork = view === 'work' && area ? part : '用件';
  $('open-type').hidden = inWork === '数字';
  const hasProject = mineIn(area).some(p => !closed(p));
  $('open-type').textContent = view === 'own' && ownPart === '健康' ? '体重を記録'
    : view === 'own' && ownPart === '勉強' ? (studies.length ? '勉強を記録' : '資格を追加')
      : view === 'project' ? '用件を追加'
        : { 案件: '案件を追加', 工程表: hasProject ? '工程を追加' : '案件を追加', 部下: '部下を追加' }[inWork] || '手で入力';
}

async function renderOwn(items) {
  $('own-parts').replaceChildren(...['用件', '健康', '勉強'].map(name => {
    const b = el('button', { type: 'button', textContent: name, ariaPressed: String(ownPart === name) });
    b.addEventListener('click', guard(async () => { ownPart = name; await render(); }));
    return b;
  }));
  if (ownPart === '健康') return renderHealth($('own-list'));
  if (ownPart === '勉強') return renderStudy($('own-list'));
  renderArea($('own-list'), items.filter(i => i.area === '個人'));
}

async function render() {
  const now = new Date();
  projects = (await allOf('projects')).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt - b.createdAt);
  $('date').textContent = `${now.getMonth() + 1}月${now.getDate()}日（${WEEK[now.getDay()]}）`;
  const items = await allItems();
  people = (await allOf('people')).sort((a, b) => (a.next || '9999').localeCompare(b.next || '9999') || a.createdAt - b.createdAt);
  studies = (await allOf('studies')).sort((a, b) => (a.exam || '9999').localeCompare(b.exam || '9999') || a.createdAt - b.createdAt);
  stall = await store('readonly', s => s.get('stall'), 'settings') || null;
  grades = await store('readonly', s => s.get('grades'), 'settings') || null;
  studyLimit = await store('readonly', s => s.get('study'), 'settings') || null;
  corp = await store('readonly', s => s.get('corp'), 'settings') || null;
  if (view === 'today') await renderToday(items);
  if (view === 'work') await renderWork(items);
  if (view === 'project') await renderProject(items);
  if (view === 'report') await renderReport();
  if (view === 'person') await renderPerson(items);
  if (view === 'ledger') await renderLedger();
  if (view === 'own') await renderOwn(items);
  if (view === 'settings') await checks();
  if (view === 'words') await renderWords(items);
  setAdders();
}

// ---- 入力欄 ----
// iPhoneの日付欄は余白の分だけ幅からはみ出すため、枠と余白は外側の要素に付ける。
function field(name, control) {
  return el('label', { className: 'field' }, el('span', { textContent: name }), el('span', { className: 'box' }, control));
}

function select(name, options, value, onChange) {
  const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
  s.value = value;
  s.addEventListener('change', () => onChange(s.value));
  return field(name, s);
}

function input(name, type, value, onChange) {
  const i = el('input', { type, value });
  i.addEventListener('input', () => onChange(i.value));
  return field(name, i);
}

function fields(d) {
  const kind = select('種類', Parse.KINDS.map(k => [k, k]), d.kind, v => { d.kind = v; });
  const place = select('区分', [['', '区分なし'], ...Parse.AREAS.map(a => [a, a])], d.area, v => {
    d.area = v;
    if (d.project && projectOf(d)?.area !== v) d.project = link.querySelector('select').value = '';
  });
  const choices = projects.filter(p => !closed(p) || p.id === d.project);
  const link = select('案件', [['', '案件なし'], ...choices.map(p => [p.id, `${p.name}（${personOf(p.owner)?.name || p.area}）`])], projectOf(d) ? d.project : '', v => {
    d.project = v;
    if (v) d.area = place.querySelector('select').value = projectOf(d).area;
  });
  link.hidden = !choices.length;
  link.classList.add('both');
  return [
    input('内容', 'text', d.title, v => { d.title = v; }),
    el('div', { className: 'fields' },
      kind, place, link,
      input('日付', 'date', d.due, v => { d.due = v; }),
      input('時刻', 'time', d.time, v => { d.time = v; })),
  ];
}

// 2回押したときだけ実行する。
function twice(button, asking, run) {
  const usual = button.textContent;
  let armed;
  const reset = () => { clearTimeout(armed); armed = undefined; button.textContent = usual; };
  button.addEventListener('click', guard(async () => {
    if (!armed) {
      button.textContent = asking;
      armed = setTimeout(reset, 4000);
      return;
    }
    reset();
    await run();
  }));
  return reset;
}

// ---- 1件の編集 ----
let editing;
function edit(item, focus) {
  const isNew = !item.createdAt;
  editing = { ...item };
  const next = input('次の一歩', 'text', item.next || '', v => { editing.next = v; });
  const showNext = () => { next.hidden = !isLong(editing); };
  const form = el('div', {}, ...fields(editing), next);
  form.addEventListener('change', showNext);
  showNext();
  const note = el('textarea', { rows: 3, value: item.note || '' });
  note.addEventListener('input', () => { editing.note = note.value; });
  form.append(field('メモ', note));
  if (item.steps && item.steps.length) {
    form.append(el('details', {}, el('summary', { textContent: `終わった一歩（${item.steps.length}件）` }),
      ...item.steps.slice().reverse().map(s => el('p', { className: 'hint', textContent: `${shortDate(s.on)} ${s.text}` }))));
  }
  $('edit-form').replaceChildren(form);
  $('edit-title').textContent = isNew ? '用件を追加' : '用件を直す';
  $('edit-more').hidden = isNew;
  $('edit-finish').hidden = isNew || !isLong(item) || item.done;
  $('edit').showModal();
  if (focus === 'next') next.querySelector('input').focus();
  if (isNew) form.querySelector('input').focus();
}

// 開いている画面に合わせて、区分と日付の初めの値を入れておく。
$('open-type').addEventListener('click', () => {
  if (view === 'work' && area && part === '案件') return newProject();
  if (view === 'work' && area && part === '部下') return newPerson();
  if (view === 'work' && area && part === '工程表') return mineIn(area).some(p => !closed(p)) ? editStage() : newProject();
  if (view === 'own' && ownPart === '健康') return editWeight();
  if (view === 'own' && ownPart === '勉強') return addStudyLog();
  const project = view === 'project' ? projectOf({ project: projectId }) : null;
  edit({
    id: crypto.randomUUID(),
    kind: 'タスク',
    area: project ? project.area : { work: area, own: '個人' }[view] || '',
    project: project ? project.id : '',
    title: '',
    due: view === 'today' ? Parse.iso(new Date()) : '',
    time: '',
    done: false,
  });
});

const closeEdit = guard(async () => { $('edit').close(); await render(); });
$('edit-close').addEventListener('click', closeEdit);
$('edit-save').addEventListener('click', guard(async () => {
  if (!editing.title.trim()) return toast('内容を入れてください');
  const old = await store('readonly', s => s.get(editing.id));
  await put({ createdAt: Date.now(), ...editing, title: editing.title.trim() });
  if (old) await remember(old.title, editing.title.trim());
  await closeEdit();
  toast(old ? '直しました' : '追加しました');
}));
$('edit-today').addEventListener('click', guard(async () => {
  await put({ ...editing, due: Parse.iso(new Date()) });
  await closeEdit();
  toast('今日の用件にしました');
}));
$('edit-finish').addEventListener('click', guard(async () => {
  await put({ ...editing, done: true, doneOn: Parse.iso(new Date()) });
  await closeEdit();
}));
const resetDelete = twice($('edit-delete'), 'もう一度押すと消えます', async () => {
  await store('readwrite', s => s.delete(editing.id));
  await closeEdit();
  toast('消しました');
});
$('edit').addEventListener('close', resetDelete);

// ---- 言葉の辞書 ----
async function register(word, wrongs) {
  const old = await store('readonly', s => s.get(word), 'words');
  const list = [...new Set([...(old ? old.wrongs : []), ...wrongs])].filter(w => w && w !== word);
  await store('readwrite', s => s.put({ word, wrongs: list }), 'words');
}

// 本人が直した箇所を候補として覚える。登録するかどうかは本人が決める。
async function remember(beforeText, afterText) {
  const words = await allOf('words');
  for (const { from, to } of Words.learn(beforeText, afterText)) {
    const id = `${from}→${to}`;
    const old = await store('readonly', s => s.get(id), 'hints');
    const have = words.some(w => w.word === to && w.wrongs.includes(from));
    if (!old && !have) await store('readwrite', s => s.put({ id, from, to, hidden: false }), 'hints');
  }
}

// 案件、部下、資格の名前も、登録した言葉と同じように誤変換の手がかりに使う。
async function vocabulary() {
  const words = await allOf('words');
  const names = new Set([...projects.filter(p => !closed(p)), ...people, ...studies].map(p => p.name).filter(n => n.length > 1));
  for (const w of words) names.delete(w.word);
  return [...words, ...[...names].map(word => ({ word, wrongs: [] }))];
}

async function suggestions(items) {
  const [words, hints] = await Promise.all([vocabulary(), allOf('hints')]);
  const known = new Set([...words.flatMap(w => [w.word, ...w.wrongs]), ...hints.filter(h => h.hidden).map(h => h.id)]);
  return [
    ...hints.filter(h => !h.hidden && h.from),
    ...Words.frequent(items.map(i => i.title), known).slice(0, 5).map(f => ({ id: f.word, word: f.word, n: f.n })),
  ];
}

function hintCard(h) {
  const yes = el('button', { type: 'button', textContent: '登録する' });
  const no = el('button', { type: 'button', className: 'quiet', textContent: '出さない' });
  yes.addEventListener('click', guard(async () => {
    await register(h.from ? h.to : h.word, h.from ? [h.from] : []);
    if (h.from) await store('readwrite', s => s.delete(h.id), 'hints');
    await render();
    toast('辞書に登録しました');
  }));
  no.addEventListener('click', guard(async () => {
    await store('readwrite', s => s.put({ ...h, hidden: true }), 'hints');
    await render();
  }));
  return el('div', { className: 'card' },
    el('p', { className: 'ask', textContent: h.from ? `次から「${h.from}」を「${h.to}」に直しますか` : `「${h.word}」を辞書に登録しますか` }),
    el('p', { className: 'hint', textContent: h.from ? '話した内容を入れるとき、自動で置き換えます。' : `${h.n}件の用件に出ています。登録すると、似た誤変換があったときにお知らせします。` }),
    el('div', { className: 'row' }, no, yes));
}

async function renderWords(items) {
  const words = await allOf('words');
  const hints = await suggestions(items);
  $('hint-list').replaceChildren(...(hints.length ? [el('h3', { textContent: '登録の候補' }), ...hints.map(hintCard)] : []));
  $('word-list').replaceChildren(...(words.length ? words.map(w => {
    const drop = el('button', { type: 'button', className: 'danger', textContent: '消す' });
    twice(drop, '本当に消す', async () => {
      await store('readwrite', s => s.delete(w.word), 'words');
      await render();
    });
    return el('div', { className: 'item word' },
      el('span', { className: 'body' },
        el('span', { className: 'title', textContent: w.word }),
        el('span', { className: 'meta', textContent: w.wrongs.length ? `${w.wrongs.join('、')} を直す` : '似た言葉があればお知らせ' })),
      drop);
  }) : [el('p', { className: 'hint', textContent: 'まだ登録がありません。' })]));
}

$('word-add').addEventListener('click', guard(async () => {
  const word = $('word-right').value.trim();
  if (word.length < 2) return toast('正しい言葉を2文字以上で入れてください');
  const wrongs = $('word-wrong').value.split(/[、,\s]+/).filter(Boolean);
  if (wrongs.some(w => w.length < 2)) return toast('間違われる形も2文字以上で入れてください');
  await register(word, wrongs);
  $('word-right').value = $('word-wrong').value = '';
  await render();
  toast('辞書に登録しました');
}));

// ---- 話して追加 ----
let draft = [];

// 辞書で直した箇所と、似た言葉のお知らせ。どちらも1回押せば切り替わる。
function wordNotes(d, title) {
  const swap = (text, action, from, to, after) => {
    const b = el('button', { type: 'button', textContent: action });
    const line = el('div', { className: 'fix' }, el('span', { textContent: text }), b);
    b.addEventListener('click', () => {
      d.title = d.title.replaceAll(from, to);
      after(from, to);
      title.value = d.title;
      line.remove();
    });
    return line;
  };
  const seen = new Set();
  return [
    ...d.marks.filter(m => !seen.has(m.from) && seen.add(m.from) && d.title.includes(m.to))
      .map(m => swap(`辞書で直しました：${m.from} → ${m.to}`, '元に戻す', m.to, m.from, () => { d.heard = d.title; })),
    ...d.like.map(m => swap(`「${m.from}」は「${m.to}」ですか`, '直す', m.from, m.to, () => {})),
  ];
}

async function review(text) {
  const words = await vocabulary();
  const here = before === 'project' ? projectOf({ project: projectId }) : null;
  draft = Parse.split(text).map(raw => {
    const fixed = Words.apply(raw, words);
    const d = Parse.one(fixed.text);
    const weight = Weight.spoken(/[|｜]/.test(raw) ? d.title : raw, Parse.iso(new Date()));
    if (weight) return { weight: true, on: weight.id, kg: weight.kg.toFixed(1), title: '' };
    const study = heardStudy(/[|｜]/.test(raw) ? d.title : fixed.text, Parse.iso(new Date()));
    if (study) return study;
    const project = findProject(d) || (here && (!d.area || d.area === here.area) ? here : null);
    if (project) d.area = project.area;
    return { ...d, project: project ? project.id : '', heard: d.title, marks: fixed.marks, like: Words.similar(d.title, words) };
  });
  if (!draft.length) return toast('文字が入っていません');
  $('review-list').replaceChildren(...draft.map(d => {
    const parts = d.weight || d.study ? [] : fields(d);
    const card = el('div', { className: d.unsure ? 'card unsure' : 'card' }, ...(d.study ? heardStudyFields(d) : d.weight
      ? [kgInput('体重（kg）', d.kg, v => { d.kg = v; }), input('日付', 'date', d.on, v => { d.on = v; })]
      : [parts[0], ...wordNotes(d, parts[0].querySelector('input')), parts[1]]));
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
  await show('review');
}

let before = 'today';
$('open-add').addEventListener('click', () => {
  before = view;
  $('paste-note').textContent = '';
  guard(show)('add');
  $('add-text').focus();
});
$('add-go').addEventListener('click', guard(() => review($('add-text').value)));
$('add-cancel').addEventListener('click', guard(() => show(before)));
$('cancel').addEventListener('click', guard(() => show('add')));

// ---- iPhoneのAIで整理 ----
let waiting = false;
function launch(url) {
  location.href = url;
}

async function askAi(text) {
  const prompt = aiPrompt(text.trim(), await vocabulary());
  waiting = true;
  launch(`shortcuts://run-shortcut?name=${encodeURIComponent(AI_NAME)}&input=text&text=${encodeURIComponent(prompt)}`);
  $('paste-note').textContent = '整理が終わったら、この画面に戻って「結果を貼り付ける」を押してください。';
}

$('ai-go').addEventListener('click', guard(async () => {
  if (!$('add-text').value.trim()) return toast('先に話した内容を入れてください');
  if (!localStorage.getItem('aiReady')) return show('ai');
  await askAi($('add-text').value);
}));
$('ai-try').addEventListener('click', guard(async () => {
  before = 'today';
  $('add-text').value = AI_SAMPLE;
  await show('add');
  await askAi(AI_SAMPLE);
}));
$('ai-copy').addEventListener('click', guard(async () => {
  await navigator.clipboard.writeText(AI_RECIPE);
  toast('コピーしました');
}));
$('ai-recipe').textContent = AI_RECIPE;

// 話した文は欄に残したまま結果だけを確認画面へ送るので、失敗しても話し直さなくてよい。
$('paste').addEventListener('click', async () => {
  $('paste-note').textContent = '「ペースト」と出たら、それを押してください。';
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    $('paste-note').textContent = '読めませんでした。もう一度押して、出てきた「ペースト」を押すか、上の欄を長押しして貼り付けてください。';
    return;
  }
  if (!/[|｜]/.test(text) || text.startsWith('次の「話した内容」')) {
    $('paste-note').textContent = '整理した結果が見つかりませんでした。ショートカットが終わってから、もう一度押してください。';
    return;
  }
  $('paste-note').textContent = '';
  if (waiting) localStorage.setItem('aiReady', '1');
  waiting = false;
  guard(review)(text);
});
$('save').addEventListener('click', guard(async () => {
  const items = draft.filter(d => !d.weight && !d.study && d.title.trim());
  const learned = draft.filter(d => d.study);
  const weights = draft.filter(d => d.weight).map(d => ({ id: d.on, kg: Weight.read(d.kg), createdAt: Date.now() }));
  if (weights.some(w => w.kg === null || !w.id || w.id > Parse.iso(new Date()))) return toast('体重と日付を確かめてください');
  if (learned.some(d => !Study.minutes(d.min) || !d.on || d.on > Parse.iso(new Date()))) return toast('勉強した時間と日付を確かめてください');
  await saveHeardStudies(learned);
  await store('readwrite', s => { for (const w of weights) s.put(w); }, 'weights');
  await store('readwrite', s => {
    items.forEach(({ kind, area: a, project, title, due, time }, n) => {
      s.put({ id: crypto.randomUUID(), kind, area: a, project, title: title.trim(), due, time, done: false, createdAt: Date.now() + n });
    });
  });
  for (const d of items) await remember(d.heard, d.title.trim());
  draft = [];
  $('add-text').value = '';
  await show(before);
  toast(`${items.length + weights.length + learned.length}件を保存しました`);
}));

// ---- 設定と確認 ----
function showNet() {
  $('net').textContent = navigator.onLine ? '' : '通信なしで動作中';
}

async function checks() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const ready = Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);
  const kept = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const counts = await Promise.all(['items', ...RECORDS].map(name => store('readonly', s => s.count(), name)));
  const last = localStorage.getItem('lastBackup');
  const rows = [
    ['最後の控え', last ? shortDate(last) : 'まだありません'],
    ['保存している用件', `${counts[0]}件`],
    ['案件・目標・売上と経費', `${counts[1]}件・${counts[2]}件・${counts[3]}件`],
    ['体重・ほかの健康の記録', `${counts[4]}日分・${counts[6]}日分`],
    ['部下のページ', `${counts[5]}人分`],
    ['資格の勉強', `${counts[7]}件`],
    ['辞書の言葉', `${await store('readonly', s => s.count(), 'words')}語`],
    ['ホーム画面から起動', standalone ? 'はい' : 'いいえ（Safariで開いています）'],
    ['通信なしで開く準備', ready ? 'できています' : 'まだです。一度閉じて開き直してください'],
    ['データを消えにくくする設定', kept ? '有効' : '未許可'],
  ];
  $('stall-edit').textContent = idleLimit() ? `動きがない案件の知らせ（${idleLimit()}日）` : '動きがない案件の知らせ（日数では知らせない）';
  $('checks').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
}

for (const b of document.querySelectorAll('[data-view]')) {
  b.addEventListener('click', guard(() => show(b.dataset.view)));
}
// 通信が途中で止まっても、押したままの状態で固まらないようにする。
const soon = work => Promise.race([work, new Promise((_, stop) => { setTimeout(() => stop(new Error('時間切れ')), 30000); })]);
$('update-check').addEventListener('click', async () => {
  const b = $('update-check');
  b.disabled = true;
  b.textContent = '確かめています…';
  try {
    if (!await soon(Update.check())) toast(`最新です（${$('version').textContent}）`);
    else if (!$('update-note').hidden) {
      toast('新しい版があります。入力中のものを保存してから、画面の上のボタンで切り替えてください');
      scrollTo(0, 0);
    }
  } catch {
    toast('確かめられませんでした。ネットにつないで、もう一度押してください');
  }
  b.disabled = false;
  b.textContent = '最新にする';
});
$('sample').addEventListener('click', guard(() => { before = 'today'; return review(SAMPLE); }));

// ---- 控え ----
// 最後の控えから7日たったら、「今日」に知らせを出す。
function backupDue(items) {
  if (!items.length) return false;
  const last = localStorage.getItem('lastBackup')
    || Parse.iso(new Date(Math.min(...items.map(i => i.createdAt))));
  return last <= Parse.iso(Parse.addDays(new Date(), -7));
}

const backedUp = () => {
  localStorage.setItem('lastBackup', Parse.iso(new Date()));
  return render();
};

// 共有画面はボタンを押した直後にしか開けないため、作成と送信を分ける。
let backupFile = null;
$('make').addEventListener('click', guard(async () => {
  const password = $('pass').value;
  if (password.length < 8) return toast('パスワードは8文字以上にしてください');
  if (password !== $('pass2').value) return toast('2つのパスワードが違います');
  const items = await store('readonly', s => s.getAll());
  const data = { items, words: await allOf('words'), hints: await allOf('hints') };
  for (const name of KEPT) data[name] = await allOf(name);
  const text = await Backup.seal(data, password);
  backupFile = new File([text], `jibun-${Parse.iso(new Date())}.json`, { type: 'application/json' });
  $('pass').value = $('pass2').value = '';
  $('send').hidden = false;
  toast('控えを作りました。「送る・保存する」を押してください');
}));
$('send').addEventListener('click', guard(async () => {
  if (navigator.canShare && navigator.canShare({ files: [backupFile] })) {
    try {
      await navigator.share({ files: [backupFile] });
    } catch (e) {
      if (e.name === 'AbortError') return;
      throw e;
    }
    await backedUp();
    return;
  }
  const url = URL.createObjectURL(backupFile);
  el('a', { href: url, download: backupFile.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  await backedUp();
}));
$('restore').addEventListener('click', async () => {
  const file = $('file').files[0];
  if (!file) return toast('控えのファイルを選んでください');
  try {
    const data = await Backup.open(await file.text(), $('file-pass').value);
    // 最初の版の控えは、用件の一覧だけが入っている。
    const { items, words = [], hints = [] } = Array.isArray(data) ? { items: data } : data;
    let added = 0;
    for (const name of ['items', ...KEPT]) {
      const have = new Set(await store('readonly', s => s.getAllKeys(), name));
      const fresh = (name === 'items' ? items : data[name] || []).filter(i => !have.has(i.id));
      await store('readwrite', s => { for (const i of fresh) s.put(i); }, name);
      if (name !== 'settings') added += fresh.length;
    }
    for (const w of words) await register(w.word, w.wrongs);
    const haveHints = new Set(await store('readonly', s => s.getAllKeys(), 'hints'));
    await store('readwrite', s => { for (const h of hints) if (!haveHints.has(h.id)) s.put(h); }, 'hints');
    $('file').value = $('file-pass').value = '';
    await render();
    toast(`${added}件を加えました`);
  } catch (e) {
    toast(e.message);
  }
});

twice($('wipe'), 'もう一度押すとすべて消えます', async () => {
  for (const name of ['items', 'words', 'hints', ...KEPT]) await store('readwrite', s => s.clear(), name);
  await render();
  toast('すべて消しました');
});

// ---- 起動 ----
addEventListener('online', showNet);
addEventListener('offline', showNet);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { showNet(); guard(render)(); } });
showNet();
// 案件と数字の部分（work.js）まで読み終えてから始める。
addEventListener('DOMContentLoaded', guard(async () => {
  await show('today');
  if (sessionStorage.getItem('updated')) toast(`最新の${$('version').textContent}になりました`);
  sessionStorage.removeItem('updated');
  if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
}));
