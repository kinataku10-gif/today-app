'use strict';

// 個人の画面のうち、体重の部分。

const HEALTH_NAME = '体重の取り出し';
const HEALTH_RECIPE = `ショートカットの名前は「${HEALTH_NAME}」。
1. ヘルスケアから、種類が「体重」のサンプルを、過去1年分、開始日の古い順に探す。
2. 1件ごとに「開始日を yyyy-MM-dd の形にしたもの」、空白、「値（kg）」を1行にする。
3. すべての行を改行でつなぎ、「クリップボードにコピー」する。
ほかの操作は入れない。外部への送信はしない。`;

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
let range = 90;

function svg(tag, attrs, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function weightChart(list, goal, today) {
  const W = 360, H = 200, L = 36, R = 14, T = 14, B = 26;
  const end = Weight.dayNo(today);
  const shown = range ? list.filter(w => Weight.dayNo(w.id) > end - range) : list;
  if (shown.length < 2) return el('p', { className: 'hint', textContent: 'この期間に2日分以上の記録があると、グラフが出ます。' });

  const values = [...shown.map(w => w.kg), ...(goal ? [goal.target] : [])];
  const low = Math.min(...values), high = Math.max(...values);
  const step = [0.5, 1, 2, 5, 10, 20, 50].find(s => (high - low) / s <= 4) || 100;
  const y0 = Math.floor((low - step * 0.2) / step) * step, y1 = Math.ceil((high + step * 0.2) / step) * step;
  const x0 = Weight.dayNo(shown[0].id), x1 = Weight.dayNo(shown[shown.length - 1].id);
  const x = w => L + (Weight.dayNo(w.id) - x0) / (x1 - x0) * (W - L - R);
  const y = kg => T + (y1 - kg) / (y1 - y0) * (H - T - B);
  const day = s => s.slice(5).split('-').map(Number).join('/');
  const label = (tx, ty, text, anchor, cls = '') => svg('text', { x: tx, y: ty, 'text-anchor': anchor, class: cls }, text);

  const first = shown[0], last = shown[shown.length - 1];
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `体重の変化。${day(first.id)}の${kgText(first.kg)}から${day(last.id)}の${kgText(last.kg)}まで` });
  for (let v = y0; v <= y1 + 1e-9; v += step) {
    chart.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }), label(L - 6, y(v) + 4, String(Math.round(v * 10) / 10), 'end'));
  }
  if (goal) {
    chart.append(svg('line', { x1: L, x2: W - R, y1: y(goal.target), y2: y(goal.target), class: 'target' }),
      label(L + 4, y(goal.target) - 5, `目標 ${goal.target.toFixed(1)}`, 'start'));
  }
  chart.append(label(L, H - 6, day(first.id), 'start'), label(W - R, H - 6, day(last.id), 'end'),
    svg('polyline', { points: shown.map(w => `${x(w)},${y(w.kg)}`).join(' '), class: 'series' }));
  const cross = svg('line', { y1: T, y2: H - B, class: 'cross' });
  const dot = svg('circle', { r: 5, class: 'dot' });
  chart.append(cross, dot);

  // 触れた場所にいちばん近い日を、グラフの上の行に出す。
  const read = el('p', { className: 'read' });
  const pick = w => {
    for (const k of ['x1', 'x2']) cross.setAttribute(k, x(w));
    dot.setAttribute('cx', x(w));
    dot.setAttribute('cy', y(w.kg));
    read.textContent = `${w.id.replaceAll('-', '/')}　${kgText(w.kg)}`;
  };
  const near = e => {
    const box = chart.getBoundingClientRect();
    const at = (e.clientX - box.left) / box.width * W;
    pick(shown.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a)));
  };
  chart.addEventListener('pointermove', near);
  chart.addEventListener('pointerdown', near);
  pick(last);
  return el('div', { className: 'chart' }, read, chart);
}

// ---- ヘルスケアから取り込む ----
function healthImport() {
  const note = el('p', { className: 'warn', role: 'status' });
  const box = el('textarea', { rows: 3, ariaLabel: '取り出した体重', placeholder: '2026-01-01 70.5' });
  return el('details', {}, el('summary', { textContent: 'ヘルスケアから取り込む' }),
    el('p', { className: 'hint', textContent: 'iPhoneに最初から入っている「ショートカット」アプリで、体重を取り出す部品を1回だけ作ります。記録はiPhoneの外に出ません。' }),
    el('ol', { className: 'steps' },
      el('li', {}, '作り方の文をコピーします。', button('作り方の文をコピー', async () => { await navigator.clipboard.writeText(HEALTH_RECIPE); toast('コピーしました'); })),
      el('li', {}, '「ショートカット」アプリを開き、「ショートカットを説明」の欄に貼り付けて「↑」を押します。', el('a', { className: 'button', href: 'shortcuts://create-shortcut', textContent: 'ショートカットアプリを開く' })),
      el('li', {}, 'できたものを動かします。ヘルスケアの体重を読む許可を求められたら、許可します。', button('体重を取り出す', () => launch(`shortcuts://run-shortcut?name=${encodeURIComponent(HEALTH_NAME)}`))),
      el('li', {}, 'このアプリに戻り、下の欄を長押しして貼り付け、「取り込む」を押します。', box,
        button('取り込む', async () => {
          const found = Weight.parse(box.value, Parse.iso(new Date()));
          if (!found.length) { note.textContent = '日付と体重を読み取れませんでした。1行に「2026-01-01 70.5」の形で入っているか確かめてください。'; return; }
          const have = new Set((await allOf('weights')).map(w => w.id));
          const fresh = found.filter(w => !have.has(w.id));
          await store('readwrite', s => { for (const w of fresh) s.put({ ...w, createdAt: Date.now() }); }, 'weights');
          await render();
          toast(`${fresh.length}日分を加えました${found.length > fresh.length ? `（記録済みの${found.length - fresh.length}日分はそのままです）` : ''}`);
        }, 'main'), note)));
}

// ---- 画面 ----
async function renderWeight(target) {
  const today = Parse.iso(new Date());
  const [list, goal] = await Promise.all([weightsByDay(), store('readonly', s => s.get('weight'), 'settings')]);
  if (!list.length) {
    target.replaceChildren(el('p', { className: 'hint empty', textContent: 'まだ記録がありません。下の「体重を記録」から入れてください。「話して追加」で「今朝の体重は70.5キロ」と話しても記録できます。' }), healthImport());
    return;
  }
  const last = list[list.length - 1];
  const prev = list[list.length - 2];
  const ranges = el('div', { className: 'tabs', role: 'group', ariaLabel: 'グラフの期間' }, ...RANGES.map(([days, name]) => {
    const b = button(name, () => { range = days; return render(); });
    b.ariaPressed = String(range === days);
    return b;
  }));
  const rows = list.map((w, n) => line({
    title: kgText(w.kg),
    meta: [w.id.replaceAll('-', '/'), n && `前回から${signed(w.kg - list[n - 1].kg)}`].filter(Boolean).join('・'),
    open: () => editWeight(w),
  })).reverse();
  target.replaceChildren(
    el('p', { className: 'figure', textContent: `${kgText(last.kg)} ` },
      el('span', { className: 'meta', textContent: [shortDate(last.id), prev && `前回から${signed(last.kg - prev.kg)}`].filter(Boolean).join('・') })),
    goal ? weightGoalCard(goal, list, today) : button('目標の体重と期限を決める', () => editWeightGoal(null, list), 'wide'),
    ranges, weightChart(list, goal, today),
    el('details', {}, el('summary', { textContent: `これまでの記録（${list.length}日分）` }), el('div', { className: 'list' }, ...rows)),
    healthImport());
}

// 目標があるのに今日の記録がないときだけ、「今日」に入口を出す。
async function weightPrompt() {
  const today = Parse.iso(new Date());
  const [goal, done] = await Promise.all([
    store('readonly', s => s.get('weight'), 'settings'), store('readonly', s => s.get(today), 'weights')]);
  return goal && goal.to >= today && !done ? [button('今日の体重を記録', () => editWeight(), 'wide')] : [];
}
