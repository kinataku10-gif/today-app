'use strict';

// 個人の画面のうち、体重と健康の部分。

const HEALTH_NAME = '健康の取り出し';
const HEALTH_RECIPE = `ショートカットの名前は「${HEALTH_NAME}」。ヘルスケアのサンプルを探し、文字にしてコピーする。
1. 種類が「体重」のサンプルを、過去1年分、開始日の古い順に探す。1件ごとに「体重 開始日 値」を1行にする。
2. 種類が「体脂肪率」のサンプルを、同じように探す。1件ごとに「体脂肪率 開始日 値」を1行にする。
3. 種類が「ボディマス指数（BMI）」のサンプルを、同じように探す。1件ごとに「BMI 開始日 値」を1行にする。
4. 種類が「歩数」のサンプルを、過去30日分、1日ごとにまとめて探す。1日ごとに「歩数 開始日 合計」を1行にする。
5. すべての行を改行でつなぎ、「クリップボードにコピー」する。コピーの設定は「ローカルのみ」をオンにして、ほかのデバイスと共有しない。
開始日は yyyy-MM-dd の形にする。サンプルがない種類は飛ばして続ける。ほかの操作は入れない。外部への送信はしない。`;
const WEIGHT_RECIPE = `ショートカットの名前は「${HEALTH_NAME}」。
1. ヘルスケアから、種類が「体重」のサンプルを、過去1年分、開始日の古い順に探す。
2. 1件ごとに「体重 開始日 値」を1行にする。開始日は yyyy-MM-dd の形にする。
3. すべての行を改行でつなぎ、「クリップボードにコピー」する。コピーの設定は「ローカルのみ」をオンにして、ほかのデバイスと共有しない。
ほかの操作は入れない。外部への送信はしない。`;
// すでに作ったショートカットを、「変更を説明」の欄で直すための文。
const EXPIRE_FIX = '「クリップボードにコピー」の「有効期限」を、実行した時刻の2時間後にする。「ローカルのみ」はオンのままにする。ほかの操作は変えない。';
const LOCAL_FIX = '「クリップボードにコピー」の「ローカルのみ」をオンにして、ほかのデバイスと共有しないようにする。ほかの操作は変えない。';

const kgText = n => `${n.toFixed(1)}kg`;
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(1)}kg`;
const weightsByDay = async () => (await allOf('weights')).sort((a, b) => a.id.localeCompare(b.id));

function kgInput(name, value, onChange) {
  const node = input(name, 'text', value, onChange);
  Object.assign(node.querySelector('input'), { inputMode: 'decimal', placeholder: '例：70.5', autocomplete: 'off' });
  return node;
}

// ---- 記録 ----
function editWeight(w) {
  const today = Parse.iso(new Date());
  const d = { on: w ? w.id : today, kg: w ? w.kg.toFixed(1) : '' };
  openForm(w ? '体重を直す' : '体重を記録', [
    kgInput('体重（kg）', d.kg, v => { d.kg = v; }),
    input('日付', 'date', d.on, v => { d.on = v; }),
    el('p', { className: 'hint', textContent: '記録は1日1件です。同じ日に入れ直すと、新しい数字に置き換わります。' }),
  ], async () => {
    const kg = Weight.read(d.kg);
    if (kg === null) return '体重を読み取れません。70.5 のように入れてください';
    if (!d.on || d.on > today) return '日付を確かめてください';
    await store('readwrite', s => {
      if (w && w.id !== d.on) s.delete(w.id);
      s.put({ id: d.on, kg, createdAt: Date.now() });
    }, 'weights');
  }, w && (() => store('readwrite', s => s.delete(w.id), 'weights')));
  if (!w) $('form-body').querySelector('input').focus();
}

function editWeightGoal(goal, list) {
  const last = list[list.length - 1];
  const d = { id: 'weight', target: '', to: '', start: last.kg, from: Parse.iso(new Date()), ...goal };
  const text = { target: goal ? goal.target.toFixed(1) : '', start: d.start.toFixed(1) };
  openForm('体重の目標', [
    kgInput('目標の体重（kg）', text.target, v => { text.target = v; }),
    input('期限', 'date', d.to, v => { d.to = v; }),
    el('div', { className: 'fields' },
      kgInput('始めたときの体重（kg）', text.start, v => { text.start = v; }),
      input('始めた日', 'date', d.from, v => { d.from = v; })),
  ], async () => {
    d.target = Weight.read(text.target);
    d.start = Weight.read(text.start);
    if (d.target === null || d.start === null) return '体重を読み取れません。70.5 のように入れてください';
    if (d.target === d.start) return '始めたときと違う体重を目標にしてください';
    if (!d.from || !d.to || d.to <= d.from) return '始めた日と期限を確かめてください';
    await store('readwrite', s => s.put(d), 'settings');
  }, goal && (() => store('readwrite', s => s.delete('weight'), 'settings')));
}

function weightGoalCard(goal, list, today) {
  const p = Weight.progress(goal, list, today);
  const verb = p.down ? '減らす' : '増やす';
  const notes = {
    reached: ['目標に届いています'],
    after: [`期限が過ぎました。目標まであと${kgText(p.left)}です`],
    during: [
      `あと${kgText(p.left)}。期限まで${p.days}日で、週に${p.need.toFixed(2)}kgずつ${verb}と届きます`,
      p.week === null
        ? '今のペースは、2週間以上にわたって4日分の記録がたまると計算します'
        : `直近4週間のペースは週${p.week > 0 ? '+' : '−'}${Math.abs(p.week).toFixed(2)}kg。続くと期限には約${kgText(p.end)}で、${p.enough ? '目標に届く見込みです' : '目標には届かない見込みです'}`,
    ],
  }[p.state];
  const card = el('div', { className: 'card' },
    el('p', { className: 'ask', textContent: `目標 ${kgText(goal.target)}（${goal.to.replaceAll('-', '/')}まで）` }),
    bar(p.rate, 100, '体重の目標の進み具合'),
    ...notes.map(t => el('p', { className: 'hint', textContent: t })));
  if (p.state === 'during' && p.down && p.need > 1) {
    card.append(el('p', { className: 'warn', textContent: '週1kgを超えるペースが必要です。体への負担が大きくなりやすいので、期限を延ばすことも考えてください。' }));
  }
  card.append(button('目標を直す', () => editWeightGoal(goal, list), 'quiet'));
  return card;
}

// ---- グラフ ----
const RANGES = [[30, '30日'], [90, '90日'], [0, 'すべて']];
let range = null; // 本人が選ぶまでは、記録が入る長さを自動で選ぶ。
const inRange = (all, days, today) => (days ? all.filter(w => Weight.dayNo(w.id) > Weight.dayNo(today) - days) : all);
// 90日に7日分もなく、それより前に記録があるなら、すべてを出す。
const autoRange = (all, today) => (inRange(all, 90, today).length < Math.min(7, all.length) ? 0 : 90);

function svg(tag, attrs, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

// 体重などの水準は線、1日ごとの量である歩数は0から始まる棒で表す。
const METRICS = {
  kg: { name: '体重', show: kgText },
  fat: { name: '体脂肪率', show: n => `${n.toFixed(1)}%` },
  bmi: { name: 'BMI', show: n => n.toFixed(1) },
  steps: { name: '歩数', show: n => `${n.toLocaleString('ja-JP')}歩`, bars: true },
};
let metric = 'kg';

// all は { id: 日付, v: 値 } の古い順。
function healthChart(all, { name, show, bars }, target, today, days) {
  const W = 360, H = 200, L = bars ? 48 : 36, R = 14, T = 14, B = 26;
  const shown = inRange(all, days, today);
  const older = all.length - shown.length;
  const rest = older ? `これより前の${older}日分は、「すべて」を押すと出ます。` : '';
  if (shown.length < 2) return el('p', { className: 'hint', textContent: `この期間に2日分以上の記録があると、グラフが出ます。${rest}` });

  const values = [...shown.map(w => w.v), ...(target ? [target] : []), ...(bars ? [0] : [])];
  const low = Math.min(...values), high = Math.max(...values);
  let step = 0.5;
  for (let n = 0; (high - low) / step > 4; n += 1) step *= n % 3 === 1 ? 2.5 : 2;
  const y0 = bars ? 0 : Math.floor((low - step * 0.2) / step) * step;
  const y1 = Math.ceil((high + step * 0.2) / step) * step;
  const x0 = Weight.dayNo(shown[0].id), x1 = Weight.dayNo(shown[shown.length - 1].id);
  const slot = (W - L - R) / (x1 - x0 + (bars ? 1 : 0));
  const x = w => L + (Weight.dayNo(w.id) - x0 + (bars ? 0.5 : 0)) * slot;
  const y = v => T + (y1 - v) / (y1 - y0) * (H - T - B);
  // 年をまたぐときは年も出す。「12/29〜12/30」が2日間なのか1年なのか分からなくなるため。
  const years = shown[0].id.slice(0, 4) !== shown[shown.length - 1].id.slice(0, 4);
  const day = s => (years ? s : s.slice(5)).split('-').map(Number).join('/');
  const label = (tx, ty, text, anchor) => svg('text', { x: tx, y: ty, 'text-anchor': anchor }, text);

  const first = shown[0], last = shown[shown.length - 1];
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${name}の変化。${day(first.id)}の${show(first.v)}から${day(last.id)}の${show(last.v)}まで` });
  for (let v = y0; v <= y1 + 1e-9; v += step) {
    chart.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }), label(L - 6, y(v) + 4, (Math.round(v * 10) / 10).toLocaleString('ja-JP'), 'end'));
  }
  if (target) {
    chart.append(svg('line', { x1: L, x2: W - R, y1: y(target), y2: y(target), class: 'target' }),
      label(L + 4, y(target) - 5, `目標 ${target.toFixed(1)}`, 'start'));
  }
  chart.append(label(L, H - 6, day(first.id), 'start'), label(W - R, H - 6, day(last.id), 'end'));
  if (bars) {
    const wide = Math.min(20, Math.max(slot * 0.4, slot - 2));
    for (const w of shown) chart.append(svg('rect', { x: x(w) - wide / 2, y: y(w.v), width: wide, height: y(0) - y(w.v), rx: Math.min(3, wide / 3), class: 'bar' }));
  } else {
    chart.append(svg('polyline', { points: shown.map(w => `${x(w)},${y(w.v)}`).join(' '), class: 'series' }));
  }
  const cross = svg('line', { y1: T, y2: H - B, class: 'cross' });
  const dot = svg('circle', { r: bars ? 0 : 5, class: 'dot' });
  chart.append(cross, dot);

  // 触れた場所にいちばん近い日を、グラフの上の行に出す。
  const read = el('p', { className: 'read' });
  const pick = w => {
    for (const k of ['x1', 'x2']) cross.setAttribute(k, x(w));
    dot.setAttribute('cx', x(w));
    dot.setAttribute('cy', y(w.v));
    read.textContent = `${w.id.replaceAll('-', '/')}　${show(w.v)}`;
  };
  const near = e => {
    const box = chart.getBoundingClientRect();
    const at = (e.clientX - box.left) / box.width * W;
    pick(shown.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a)));
  };
  chart.addEventListener('pointermove', near);
  chart.addEventListener('pointerdown', near);
  pick(last);
  return el('div', { className: 'chart' }, read, chart, el('p', { className: 'hint', textContent: `${shown.length}日分の記録を表示しています。${rest}` }));
}

// ---- ヘルスケアから取り込む ----
// 前に取り込んだ日は新しい内容に置き換え、本人が手や声で入れた日はそのまま残す。1日1件なので二重にはならない。
let healthResult = ''; // 直前の取り込みの結果。知らせが消えたあとも、取り込みの欄に残す。

async function importHealth(text) {
  const { kg, ...others } = Weight.parse(text, Parse.iso(new Date()));
  if (!kg.length && !Object.values(others).some(list => list.length)) return false;
  const added = {};
  let changed = 0;

  const weights = new Map((await allOf('weights')).map(w => [w.id, w]));
  const puts = kg.filter(({ id, value }) => {
    const old = weights.get(id);
    if (!old) added.kg = (added.kg || 0) + 1;
    const differs = old && old.from === 'health' && old.kg !== value;
    if (differs) changed += 1;
    return !old || differs;
  });
  await store('readwrite', s => { for (const { id, value } of puts) s.put({ id, kg: value, from: 'health', createdAt: Date.now() }); }, 'weights');

  const days = new Map((await allOf('health')).map(d => [d.id, d]));
  const touched = new Set();
  for (const [key, list] of Object.entries(others)) {
    for (const { id, value } of list) {
      const day = days.get(id) || { id, createdAt: Date.now() };
      if (day[key] === value) continue;
      if (day[key] === undefined) added[key] = (added[key] || 0) + 1;
      else changed += 1;
      days.set(id, { ...day, [key]: value });
      touched.add(id);
    }
  }
  await store('readwrite', s => { for (const id of touched) s.put(days.get(id)); }, 'health');

  const news = Weight.ITEMS.filter(i => added[i.key]).map(i => `${i.name}${added[i.key]}日分`).reverse();
  const read = kg.length + Object.values(others).reduce((n, list) => n + list.length, 0);
  const done = [news.length && `${news.join('、')}を加えました`, changed && `${changed}日分を新しい数字に直しました`].filter(Boolean).join('。')
    || `${read}件を読み取りましたが、新しい記録はありませんでした`;
  const now = new Date();
  healthResult = `${now.getHours()}時${String(now.getMinutes()).padStart(2, '0')}分の取り込み：${done}`;
  localStorage.setItem('lastHealth', Parse.iso(now));
  await render();
  toast(done);
  return true;
}

const UNREAD = '記録を読み取れませんでした。ショートカットが終わってから、もう一度押してください。';

async function pasteHealth(say) {
  say('「ペースト」と出たら、それを押してください。');
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    say('読めませんでした。もう一度押して、出てきた「ペースト」を押してください。');
    return;
  }
  if (!await importHealth(text)) {
    // 形が合わないときは、数字を0に伏せて見せる。スクショを送っても体重などが分からないようにするため。
    const row = text.split(/\r?\n/).find(t => Weight.ITEMS.some(i => i.label.test(t)));
    say(row ? `記録の形を読み取れませんでした。届いた形：${row.replace(/\d/g, '0').slice(0, 60)}` : UNREAD);
    return;
  }
  // 取り込んだ記録をクリップボードに残さない。上書きできなくても、取り込みは済んでいる。
  await navigator.clipboard.writeText('取り込み済み').catch(() => {});
}

// 取り出しをショートカットのオートメーションに任せると、アプリでの操作は貼り付けだけになる。
function healthAuto() {
  const on = localStorage.getItem('healthAuto') === '1';
  const toggle = button(on ? '「今日」の貼り付けボタンをやめる' : '「今日」に貼り付けボタンを出す', async () => {
    if (on) localStorage.removeItem('healthAuto');
    else localStorage.setItem('healthAuto', '1');
    await render();
    toast(on ? 'ボタンをやめました' : '「今日」の画面に、1日1回ボタンが出ます');
  });
  return el('details', {}, el('summary', { textContent: '取り出しを自動にする' }),
    el('p', { className: 'hint', textContent: '体重計のアプリを閉じたときに、iPhoneが記録を取り出しておきます。このアプリでは貼り付けるだけになります。先に「最初の準備」を終え、「ローカルのみ」がオンになっているか確かめてください。' }),
    el('ol', { className: 'steps' },
      el('li', {}, `「ショートカット」アプリで「${HEALTH_NAME}」を開き、「変更を説明」に次の文を貼り付けます。コピーした記録が、2時間で消えるようになります。`,
        button('2時間で消す文をコピー', async () => { await navigator.clipboard.writeText(EXPIRE_FIX); toast('コピーしました'); })),
      el('li', {}, '「ショートカット」アプリの「オートメーション」で「＋」を押し、「アプリ」を選びます。体重計のアプリを選び、「閉じた」ときだけにします。編集画面の一番上に「（体重計のアプリ）が閉じたとき」と出れば合っています。',
        el('span', { className: 'hint', textContent: '編集画面の下の「検索」に体重計のアプリの名前を入れると、別の操作が出てきます。それは選びません。' })),
      el('li', {}, `下の「検索」に「ショートカットを実行」と入れて選びます。加わった操作の「ショートカット」を押し、「${HEALTH_NAME}」を選びます。`,
        el('span', { className: 'hint', textContent: `「（体重計のアプリ）が閉じたとき」の下に「${HEALTH_NAME}を実行」が並べばできあがりです。閉じたあとに確認の知らせが出るときは、「とき」の横の「>」を開き、「すぐに実行」があれば選びます。` })),
      el('li', {}, '「今日」に貼り付けボタンを出します。', toggle)),
    el('p', { className: 'hint', textContent: '取り出しは、体重計のアプリを閉じるたびに動き、そのときコピーしていた文字は置き換わります。ロック中はヘルスケアを読めないので、時刻で動かす形は向きません。' }));
}

function healthImport() {
  const last = localStorage.getItem('lastHealth');
  const note = el('p', { className: 'warn', role: 'status', textContent: healthResult });
  const box = el('textarea', { rows: 3, ariaLabel: '取り出した記録', placeholder: '体重 2026-01-01 70.5' });
  const paste = button('2. 貼り付けて取り込む', () => pasteHealth(text => { note.textContent = text; }));
  const typed = button('この内容を取り込む', async () => { if (!await importHealth(box.value)) note.textContent = UNREAD; });
  const setup = el('details', { open: !last }, el('summary', { textContent: '最初の準備（1回だけ）' }),
    el('ol', { className: 'steps' },
      el('li', {}, '作り方の文をコピーします。', button('作り方の文をコピー', async () => { await navigator.clipboard.writeText(HEALTH_RECIPE); toast('コピーしました'); })),
      el('li', {}, '「ショートカット」アプリを開き、「ショートカットを説明」の欄に貼り付けて「↑」を押します。', el('a', { className: 'button', href: 'shortcuts://create-shortcut', textContent: 'ショートカットアプリを開く' })),
      el('li', {}, `できたものの名前が「${HEALTH_NAME}」になっているか確かめます。「編集」を押し、「クリップボードにコピー」の「ローカルのみ」がオンなら、コピーした記録はこのiPhoneだけに残ります。オフのままだと、同じApple Accountで使っている近くのMacなどでも貼り付けられます。`,
        el('span', { className: 'hint', textContent: '「URLの内容を取得」「モデルを使用」やメール、メッセージ、共有の操作が入っていたら、記録が外に出るおそれがあります。動かさずに、その操作を消してください。' }),
        button('「ローカルのみ」に直す文をコピー', async () => { await navigator.clipboard.writeText(LOCAL_FIX); toast('コピーしました。ショートカットの「変更を説明」に貼り付けます'); })),
      el('li', {}, '「設定」アプリで「アプリ」→「ショートカット」→「詳細」を開き、「大量のデータの共有を許可」をオンにします。オフだと、途中で「許可されていません」と出て止まります。',
        el('span', { className: 'hint', textContent: 'この設定は、ほかのショートカットにも効きます。「アプリ」が見当たらないときは、「設定」の中の「ショートカット」を探してください。' })),
      el('li', {}, 'このアプリに戻り、上の1と2を押します。ヘルスケアを読む許可を求められたら、許可します。')));
  return el('div', { className: 'card gap' },
    el('p', { className: 'ask', textContent: 'ヘルスケアから取り込む' }),
    el('p', { className: 'hint', textContent: last ? `前回は${shortDate(last)}。前回からの分もまとめて入るので、週1回で足ります。` : '体重、体脂肪率、BMIは過去1年分、歩数は過去30日分をまとめて入れます。入っていない項目は飛ばします。先に下の準備をしてください。' }),
    el('div', { className: 'box-list' }, button('1. 記録を取り出す', () => launch(`shortcuts://run-shortcut?name=${encodeURIComponent(HEALTH_NAME)}`)), paste),
    note, setup, healthAuto(),
    el('details', {}, el('summary', { textContent: 'うまくいかないとき' }),
      el('p', { className: 'hint', textContent: '準備でうまく作れないときは、体重だけの短い作り方で作り直します。' }),
      button('体重だけの作り方をコピー', async () => { await navigator.clipboard.writeText(WEIGHT_RECIPE); toast('コピーしました'); }, 'wide'),
      el('p', { className: 'hint', textContent: '「2」で読めないときは、下の欄を長押しして貼り付けます。1行に「体重 2026-01-01 70.5」の形で入っていれば読めます。' }), box, typed));
}

// ---- 画面 ----
async function renderHealth(target) {
  const today = Parse.iso(new Date());
  const [list, days, goal] = await Promise.all([weightsByDay(), allOf('health'), store('readonly', s => s.get('weight'), 'settings')]);
  days.sort((a, b) => a.id.localeCompare(b.id));
  const series = {
    kg: list.map(w => ({ id: w.id, v: w.kg })),
    ...Object.fromEntries(['fat', 'bmi', 'steps'].map(k => [k, days.filter(d => d[k] !== undefined).map(d => ({ id: d.id, v: d[k] }))])),
  };
  const have = Object.keys(METRICS).filter(k => series[k].length);
  if (!have.length) {
    target.replaceChildren(el('p', { className: 'hint empty', textContent: 'まだ記録がありません。体重計などの記録をヘルスケアから取り込みます。体重を手で入れるときは、下の「体重を記録」を押してください。' }), healthImport());
    return;
  }
  if (!have.includes(metric)) metric = have[0];
  const choose = (name, options, now, pick) => el('div', { className: 'tabs', role: 'group', ariaLabel: name }, ...options.map(([value, text]) => {
    const b = button(text, () => { pick(value); return render(); });
    b.ariaPressed = String(now === value);
    return b;
  }));

  const nodes = [];
  if (list.length) {
    const last = list[list.length - 1];
    const prev = list[list.length - 2];
    nodes.push(el('p', { className: 'figure', textContent: `${kgText(last.kg)} ` },
      el('span', { className: 'meta', textContent: [shortDate(last.id), prev && `前回から${signed(last.kg - prev.kg)}`].filter(Boolean).join('・') })),
    goal ? weightGoalCard(goal, list, today) : button('目標の体重と期限を決める', () => editWeightGoal(null, list), 'wide'));
  }
  const cells = have.filter(k => k !== 'kg').map(k => {
    const all = series[k];
    const last = all[all.length - 1];
    if (k !== 'steps') return [`${METRICS[k].name}・${shortDate(last.id)}`, METRICS[k].show(last.v)];
    // 今日はまだ途中なので、平均に入れない。
    const week = all.filter(d => d.id < today && d.id >= Parse.iso(Parse.addDays(new Date(), -7)));
    return week.length
      ? ['歩数・昨日までの7日の平均', METRICS.steps.show(Math.round(week.reduce((t, d) => t + d.v, 0) / week.length))]
      : [`歩数・${shortDate(last.id)}`, METRICS.steps.show(last.v)];
  });
  if (cells.length) {
    nodes.push(el('div', { className: 'sums gap' }, ...cells.map(([name, v]) => el('div', {}, el('span', { className: 'meta', textContent: name }), el('strong', { textContent: v })))));
  }
  if (have.length > 1) nodes.push(choose('グラフの項目', have.map(k => [k, METRICS[k].name]), metric, k => { metric = k; }));
  const span = range ?? autoRange(series[metric], today);
  nodes.push(choose('グラフの期間', RANGES, span, n => { range = n; }),
    healthChart(series[metric], METRICS[metric], metric === 'kg' && goal ? goal.target : 0, today, span), healthImport());
  const past = metric === 'kg'
    ? list.map((w, n) => line({
      title: kgText(w.kg),
      meta: [w.id.replaceAll('-', '/'), n && `前回から${signed(w.kg - list[n - 1].kg)}`].filter(Boolean).join('・'),
      open: () => editWeight(w),
    }))
    : series[metric].map(d => el('div', { className: 'item plain' }, el('span', { textContent: METRICS[metric].show(d.v) }), el('span', { className: 'meta', textContent: d.id.replaceAll('-', '/') })));
  const [oldest, newest] = [series[metric][0], series[metric][past.length - 1]].map(d => d.id.replaceAll('-', '/'));
  nodes.push(el('details', {}, el('summary', { textContent: `これまでの${METRICS[metric].name}（${past.length}日分）` }),
    el('p', { className: 'hint', textContent: `${oldest}から${newest}までの記録です。日付ごとに1件ずつ、新しい順に並んでいます。` }), el('div', { className: 'list' }, ...past.reverse())));
  target.replaceChildren(...nodes);
}

// 「今日」に出す入口。取り出しを自動にしていれば1日1回の貼り付けを、取り込みを使っていれば7日ごとに取り込みを、使っていなければ目標がある間だけ記録を勧める。
async function weightPrompt() {
  const today = Parse.iso(new Date());
  const last = localStorage.getItem('lastHealth');
  if (localStorage.getItem('healthAuto') === '1') {
    return last === today ? [] : [button('体重計の記録を貼り付けて取り込む', () => pasteHealth(toast), 'wide')];
  }
  if (last) {
    if (last > Parse.iso(Parse.addDays(new Date(), -7))) return [];
    return [button('ヘルスケアから取り込む', () => { ownPart = '健康'; return show('own'); }, 'wide')];
  }
  const [goal, done] = await Promise.all([
    store('readonly', s => s.get('weight'), 'settings'), store('readonly', s => s.get(today), 'weights')]);
  return goal && goal.to >= today && !done ? [button('今日の体重を記録', () => editWeight(), 'wide')] : [];
}
