'use strict';

// 仕事の画面のうち、案件と数字の部分。

const STATES = ['進行中', '見込み', '止まっている', '終わり'];
const SOURCES = {
  add: '入れた数字を足していく',
  latest: 'その時点の合計を入れる',
  sales: '売上の記録から計算する',
  profit: '売上から経費を引いて計算する',
};
const RATES = Array.from({ length: 11 }, (_, n) => [String(n * 10), `${n * 10}%`]);
const isAuto = goal => goal.source === 'sales' || goal.source === 'profit';
const closed = p => p.state === '終わり';

// ---- 入力の画面（案件、メモ、目標、数字、売上と経費で共通） ----
function openForm(title, nodes, save, remove) {
  $('form-title').textContent = title;
  $('form-body').replaceChildren(...nodes);
  const close = el('button', { type: 'button', className: 'quiet', textContent: '閉じる' });
  close.addEventListener('click', () => $('form').close());
  const ok = el('button', { type: 'button', className: 'main', textContent: '保存する' });
  ok.addEventListener('click', guard(async () => {
    const problem = await save();
    if (problem) return toast(problem);
    $('form').close();
    await render();
    toast('保存しました');
  }));
  const rows = [el('div', { className: 'row' }, close, ok)];
  if (remove) {
    const drop = el('button', { type: 'button', className: 'danger', textContent: '消す' });
    twice(drop, 'もう一度押すと消えます', async () => {
      await remove();
      $('form').close();
      await render();
      toast('消しました');
    });
    rows.push(el('div', { className: 'row' }, drop));
  }
  $('form-buttons').replaceChildren(...rows);
  $('form').showModal();
}

const numberInput = (name, value, onChange) => {
  const node = input(name, 'text', value, onChange);
  node.querySelector('input').placeholder = '例：1,200,000 または 120万';
  return node;
};

function textArea(name, value, onChange, rows = 4) {
  const t = el('textarea', { rows, value });
  t.addEventListener('input', () => onChange(t.value));
  return field(name, t);
}

const button = (text, run, className = '') => {
  const b = el('button', { type: 'button', className, textContent: text });
  b.addEventListener('click', guard(run));
  return b;
};

const bar = (value, max, label) => el('progress', { value: Math.max(0, Math.min(value, max)), max, ariaLabel: label });

// ---- 案件 ----
let projectId = '';

function editProject(p) {
  const d = { ...p };
  const owner = select('担当', [['', '決めていない'], ...people.map(x => [x.id, x.name])], personOf(d.owner) ? d.owner : '', v => { d.owner = v; });
  const setOwner = () => { owner.hidden = !people.length || d.area !== '本業'; };
  setOwner();
  openForm(p.createdAt ? '案件を直す' : '案件を追加', [
    input('案件の名前', 'text', d.name, v => { d.name = v; }),
    el('div', { className: 'fields' },
      select('区分', WORK_AREAS.map(a => [a, a]), d.area, v => { d.area = v; setOwner(); }),
      select('既存か新規か', [['既存', '既存'], ['新規', '新規']], d.type, v => { d.type = v; }),
      select('状況', STATES.map(s => [s, s]), d.state, v => { d.state = v; }),
      select('進み具合', RATES, String(d.rate), v => { d.rate = Number(v); }),
      input('期限', 'date', d.due, v => { d.due = v; }), owner),
  ], async () => {
    if (d.area !== '本業') d.owner = '';
    d.name = d.name.trim();
    if (!d.name) return '案件の名前を入れてください';
    // 区分を変えたら、つながっている用件も同じ区分にそろえる。
    if (p.createdAt && d.area !== p.area) await relink(p.id, i => ({ ...i, area: d.area }));
    await store('readwrite', s => s.put({ createdAt: Date.now(), ...d }), 'projects');
    area = d.area;
  }, p.createdAt && (async () => {
    await relink(p.id, i => ({ ...i, project: '' }));
    await store('readwrite', s => s.delete(p.id), 'projects');
    part = '案件';
    await show('work');
  }));
}

async function relink(id, change) {
  const linked = (await allOf('items')).filter(i => i.project === id);
  await store('readwrite', s => { for (const i of linked) s.put(change(i)); });
}

const newProject = () => editProject({
  id: crypto.randomUUID(), area, name: '', type: '既存', state: '進行中', rate: 0, due: '', log: [],
});

const openProject = p => {
  if (projectId !== p.id) $('memo').value = '';
  projectId = p.id;
  return show('project');
};

function projectRow(p, { showArea = false } = {}) {
  const today = Parse.iso(new Date());
  const late = Boolean(p.due && p.due < today && !closed(p));
  const node = line({
    title: p.name,
    late,
    meta: [showArea && p.area, p.state, `${p.rate}%`, p.due && `期限 ${shortDate(p.due)}`, late && '期限を過ぎています'].filter(Boolean).join('・'),
    open: guard(() => openProject(p)),
  });
  node.querySelector('.body').append(bar(p.rate, 100, `${p.name}の進み具合`));
  return node;
}

function renderProjects(target) {
  const mine = projects.filter(p => p.area === area);
  const live = mine.filter(p => !closed(p));
  const old = mine.filter(closed);
  const nodes = ['既存', '新規'].flatMap(t => group(`${t}の案件`, live.filter(p => p.type === t).map(p => projectRow(p))));
  if (!live.length) nodes.push(el('p', { className: 'hint empty', textContent: '案件はまだありません。下の「案件を追加」から入れてください。' }));
  if (old.length) {
    nodes.push(el('details', {}, el('summary', { textContent: `終わった案件（${old.length}件）` }),
      el('div', { className: 'list' }, ...old.map(p => projectRow(p)))));
  }
  target.replaceChildren(...nodes);
}

function editMemo(p, memo) {
  const d = { ...memo };
  openForm('メモを直す', [
    input('日付', 'date', d.on, v => { d.on = v; }),
    textArea('メモ', d.text, v => { d.text = v; }),
  ], async () => {
    if (!d.text.trim() || !d.on) return '日付とメモを入れてください';
    await store('readwrite', s => s.put({ ...p, log: p.log.map(m => (m.id === d.id ? { ...d, text: d.text.trim() } : m)) }), 'projects');
  }, () => store('readwrite', s => s.put({ ...p, log: p.log.filter(m => m.id !== d.id) }), 'projects'));
}

async function renderProject(items) {
  const p = projects.find(x => x.id === projectId);
  if (!p) return show('work');
  const mine = items.filter(i => i.project === p.id);
  const live = mine.filter(i => !i.done);
  const done = mine.filter(i => i.done);
  $('project-name').textContent = p.name;
  $('project-meta').textContent = [p.area, p.type, p.state, personOf(p.owner) && `担当 ${personOf(p.owner).name}`, p.due && `期限 ${shortDate(p.due)}`].filter(Boolean).join('・');
  $('project-rate').replaceChildren(bar(p.rate, 100, '進み具合'), el('span', { textContent: `${p.rate}%` }));
  $('project-plan').replaceChildren(...projectPlan(p));
  const memos = [...p.log].sort((a, b) => b.on.localeCompare(a.on)).map(m => line({ title: m.text, meta: shortDate(m.on), open: () => editMemo(p, m) }));
  $('memo-list').replaceChildren(...(memos.length ? [el('div', { className: 'list' }, ...memos)] : []));
  $('project-items').replaceChildren(
    ...group('この案件の用件', live.map(i => (isLong(i) ? stepRow(i) : row(i))), 'まだありません。下の「用件を追加」から入れてください。'),
    ...(done.length ? [el('details', {}, el('summary', { textContent: `終わった用件（${done.length}件）` }),
      el('div', { className: 'list' }, ...done.map(i => row(i))))] : []));
}

// 話した内容に案件の名前が入っていれば、その案件につなぐ。複数の区分に同じ名前があるときは決めない。
function findProject(d) {
  const plain = s => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  const text = plain(d.title);
  const hits = projects.filter(p => !closed(p) && p.name.length > 1 && (!d.area || d.area === p.area) && text.includes(plain(p.name)))
    .sort((a, b) => plain(b.name).length - plain(a.name).length);
  if (!hits.length || (hits[1] && plain(hits[1].name) === plain(hits[0].name))) return null;
  return hits[0];
}

// ---- 目標の数字 ----
function editGoal(g) {
  const d = { ...g, target: g.target ? Numbers.show(g.target) : '' };
  const sources = Object.entries(SOURCES).filter(([k]) => d.area === '法人' || (k !== 'sales' && k !== 'profit'));
  const unit = input('単位', 'text', d.unit, v => { d.unit = v; });
  const setUnit = () => { unit.hidden = isAuto(d); };
  setUnit();
  const logs = (g.logs || []).map((l, n) => ({ ...l, n })).sort((a, b) => b.on.localeCompare(a.on) || b.n - a.n);
  openForm(g.createdAt ? '目標を直す' : '目標を追加', [
    input('目標の名前', 'text', d.name, v => { d.name = v; }),
    numberInput('目標の数字', d.target, v => { d.target = v; }),
    select('今の数字の出し方', sources, d.source, v => { d.source = v; setUnit(); }),
    unit,
    el('div', { className: 'fields' },
      input('開始', 'date', d.from, v => { d.from = v; }),
      input('期限', 'date', d.to, v => { d.to = v; })),
    ...(logs.length && !isAuto(g) ? [el('details', {}, el('summary', { textContent: `入れた数字（${logs.length}件）` }),
      ...logs.map(l => {
        const drop = el('button', { type: 'button', className: 'danger', textContent: '消す' });
        const node = el('div', { className: 'fix' }, el('span', { textContent: `${shortDate(l.on)} ${Numbers.show(l.value, g.unit)}` }), drop);
        twice(drop, '本当に消す', () => { d.logs = d.logs.filter(x => x.id !== l.id); node.remove(); toast('「保存する」を押すと消えます'); });
        return node;
      }))] : []),
  ], async () => {
    const target = Numbers.read(d.target);
    if (!d.name.trim()) return '目標の名前を入れてください';
    if (!(target > 0)) return '目標の数字を読み取れません。1,200,000 や 120万 のように入れてください';
    if (!d.from || !d.to || d.from > d.to) return '開始と期限の日付を確かめてください';
    await store('readwrite', s => s.put({ createdAt: Date.now(), ...d, name: d.name.trim(), unit: isAuto(d) ? '円' : d.unit.trim(), target }), 'goals');
  }, g.createdAt && (() => store('readwrite', s => s.delete(g.id), 'goals')));
}

function newGoal(term) {
  const now = new Date();
  const year = now.getFullYear() + (now.getMonth() === 11 ? 1 : 0); // 12月に作る目標は翌年分とみなす。
  const { from, to } = term || (area === '法人' && corp ? termAt(Parse.iso(now)) : { from: `${year}-01-01`, to: `${year}-12-31` });
  editGoal({
    id: crypto.randomUUID(), area, name: term ? '売上目標' : '', target: 0, unit: '円',
    source: area === '法人' ? 'sales' : 'add', from, to, logs: [],
  });
}

function addNumber(g) {
  const d = { on: Parse.iso(new Date()), value: '' };
  openForm(g.name, [
    numberInput(g.source === 'add' ? `増えた分${g.unit && `（${g.unit}）`}` : `今の合計${g.unit && `（${g.unit}）`}`, '', v => { d.value = v; }),
    input('日付', 'date', d.on, v => { d.on = v; }),
  ], async () => {
    const value = Numbers.read(d.value);
    if (value === null || !d.on) return '数字と日付を確かめてください';
    await store('readwrite', s => s.put({ ...g, logs: [...g.logs, { id: crypto.randomUUID(), on: d.on, value }] }), 'goals');
  });
}

function goalCard(g, money) {
  const p = Numbers.progress(g, money, Parse.iso(new Date()));
  const n = v => Numbers.show(v, g.unit);
  const gap = p.value - p.pace;
  const notes = {
    reached: ['目標に届いています'],
    before: [`${shortDate(g.from)}から始まります`],
    after: [`期限が過ぎました。目標まであと${n(p.left)}でした`],
    during: [
      `あと${n(p.left)}${p.monthly ? `（1か月あたり${n(p.monthly)}）` : `、残り${p.restDays}日`}`,
      `今日までの目安は${n(p.pace)}で、${gap === 0 ? '目安どおりです' : `${n(Math.abs(gap))}${gap > 0 ? '上回っています' : '足りません'}`}`,
    ],
  }[p.state];
  return el('div', { className: 'card' },
    el('p', { className: 'ask', textContent: g.name }),
    el('p', { className: 'figure', textContent: `${n(p.value)} ` }, el('span', { className: 'meta', textContent: `／ ${n(g.target)}（${p.rate}%）` })),
    bar(p.value, g.target, `${g.name}の達成率`),
    ...notes.map(t => el('p', { className: 'hint', textContent: t })),
    el('p', { className: 'hint', textContent: `${g.from.replaceAll('-', '/')} 〜 ${g.to.replaceAll('-', '/')}` }),
    el('div', { className: 'row' },
      button('目標を直す', () => editGoal(g), 'quiet'),
      ...(isAuto(g) ? [] : [button('数字を入れる', () => addNumber(g))])));
}

// ---- 法人の決算月と税の扱い ----
const TAXES = ['税抜', '税込'];
const termAt = date => Numbers.term(corp.endMonth, date, corp.founded);

async function editCorp() {
  const d = { id: 'corp', endMonth: '', tax: '', founded: '', ...corp };
  const used = (await allOf('money')).length;
  openForm('法人の決算月と税の扱い', [
    select('決算月', [['', '選んでください'], ...Array.from({ length: 12 }, (_, n) => [String(n + 1), `${n + 1}月`])], String(d.endMonth), v => { d.endMonth = Number(v); }),
    select('入れる金額', [['', '選んでください'], ...TAXES.map(t => [t, `${t}にそろえる`])], d.tax, v => { d.tax = v; }),
    ...(used ? [el('p', { className: 'warn', textContent: `税抜と税込を変えても、記録済みの${used}件の金額は計算し直しません。` })] : []),
    input('設立日（設立した期だけ使います。空でもかまいません）', 'date', d.founded, v => { d.founded = v; }),
  ], async () => {
    if (!d.endMonth || !d.tax) return '決算月と、税抜か税込かを選んでください';
    await store('readwrite', s => s.put(d), 'settings');
  });
}

// ---- 法人の売上と経費 ----
const CATEGORIES = ['仕入', '外注費', '役員報酬', '給料', '社会保険料', '地代家賃', '通信費', 'ソフト・AI利用料', '広告宣伝費', '旅費交通費', '会議費', '交際費', '消耗品費', '支払手数料', 'その他'];

function editMoney(m) {
  const d = { ...m, amount: m.amount ? Numbers.show(m.amount) : '' };
  const category = select('科目', [['', '科目なし'], ...CATEGORIES.map(c => [c, c])], d.category || '', v => { d.category = v; });
  category.classList.add('both');
  category.hidden = d.type !== '経費';
  openForm(m.createdAt ? `${m.type}を直す` : `${m.type}を記録`, [
    numberInput(`金額（${corp.tax}・円）`, d.amount, v => { d.amount = v; }),
    input('内容', 'text', d.name, v => { d.name = v; }),
    el('div', { className: 'fields' },
      select('種類', [['売上', '売上'], ['経費', '経費']], d.type, v => { d.type = v; category.hidden = v !== '経費'; }),
      input('日付', 'date', d.on, v => { d.on = v; }), category),
  ], async () => {
    const amount = Numbers.read(d.amount);
    if (!(amount > 0)) return '金額を読み取れません。12,000 や 120万 のように入れてください';
    if (!d.on) return '日付を入れてください';
    await store('readwrite', s => s.put({ createdAt: Date.now(), ...d, name: d.name.trim(), category: d.type === '経費' ? d.category : '', amount: Math.round(amount) }), 'money');
  }, m.createdAt && (() => store('readwrite', s => s.delete(m.id), 'money')));
}

const newMoney = type => editMoney({ id: crypto.randomUUID(), type, on: Parse.iso(new Date()), amount: 0, name: '', category: '' });

function moneyNodes(money) {
  if (!corp) {
    return [el('h2', { textContent: '売上と経費' }), el('div', { className: 'card' },
      el('p', { className: 'ask', textContent: '最初に、決算月と税の扱いを決めます' }),
      el('p', { className: 'hint', textContent: '金額を税抜か税込のどちらかにそろえるためです。あとで設定から変えられます。' }),
      button('決める', editCorp, 'main wide'))];
  }
  const month = Parse.iso(new Date()).slice(0, 7);
  const now = Numbers.total(money, `${month}-01`, `${month}-31`);
  const cell = (name, n) => el('div', {}, el('span', { className: 'meta', textContent: name }), el('strong', { textContent: Numbers.show(n, '円') }));
  const sorted = [...money].sort((a, b) => b.on.localeCompare(a.on) || b.createdAt - a.createdAt);
  return [
    el('h2', { textContent: `今月の売上と経費（${Number(month.slice(5))}月・${corp.tax}）` }),
    el('div', { className: 'sums' }, cell('売上', now.sales), cell('経費', now.cost), cell('差し引き', now.profit)),
    el('div', { className: 'row' }, button('売上を記録', () => newMoney('売上')), button('経費を記録', () => newMoney('経費'))),
    button('期の損益と着地見込みを見る', () => { reportDate = Parse.iso(new Date()); return show('report'); }, 'main wide'),
    ...Numbers.months(money).map(t => el('details', { className: 'month', open: t.month === month },
      el('summary', {}, el('span', { textContent: `${t.month.slice(0, 4)}年${Number(t.month.slice(5))}月` }),
        el('span', { className: 'meta', textContent: `売上 ${Numbers.show(t.sales)}・経費 ${Numbers.show(t.cost)}` })),
      el('div', { className: 'list' }, ...sorted.filter(m => m.on.startsWith(t.month)).map(m => line({
        title: `${m.type === '経費' ? '−' : ''}${Numbers.show(m.amount, '円')}`,
        meta: [shortDate(m.on), m.type, m.category, m.name].filter(Boolean).join('・'),
        open: () => editMoney(m),
      }))))),
  ];
}

async function renderNumbers(target) {
  const [goals, money] = await Promise.all([allOf('goals'), allOf('money')]);
  const mine = goals.filter(g => g.area === area).sort((a, b) => a.to.localeCompare(b.to) || a.createdAt - b.createdAt);
  target.replaceChildren(
    el('h2', { textContent: '目標' }),
    ...(mine.length ? mine.map(g => goalCard(g, money)) : [el('p', { className: 'hint', textContent: 'まだありません。名前、目標の数字、期限を入れると、今の進み具合を計算します。' })]),
    button('目標を追加', () => newGoal(), 'wide'),
    ...(area === '法人' ? moneyNodes(money) : []));
}

// ---- 期の損益と着地見込み ----
let reportDate = '';

// 記録のない月で横に長くならないように、最初に記録した月から、今月か最後に記録した月までを出す。
function reportTable(t, today) {
  const used = t.months.filter((m, n) => t.sales.by[n] || t.cost.by[n]);
  if (!used.length) return el('p', { className: 'hint', textContent: 'この期の記録はまだありません。' });
  const last = [used[used.length - 1], today.slice(0, 7)].sort()[1];
  const shown = t.months.map(m => m >= used[0] && m <= last);
  const yen = n => Numbers.show(n).replace('-', '−');
  const head = el('tr', {}, el('th', { textContent: '科目', scope: 'col' }), el('th', { textContent: '期の累計', scope: 'col' }),
    ...t.months.filter((_, n) => shown[n]).map(m => el('th', { textContent: `${Number(m.slice(5))}月`, scope: 'col' })));
  const tr = (name, r, className = '') => el('tr', { className }, el('th', { textContent: name, scope: 'row' }),
    ...[r.total, ...r.by.filter((_, k) => shown[k])].map(n => el('td', { textContent: yen(n), className: n < 0 ? 'late' : '' })));
  return el('div', { className: 'scroll', tabIndex: 0, role: 'region', ariaLabel: '月ごとの損益' }, el('table', {}, el('thead', {}, head), el('tbody', {},
    tr('売上', t.sales, 'strong'), ...t.costs.map(c => tr(c.name, c)), tr('経費の合計', t.cost, 'strong'), tr('利益', t.profit, 'strong'))));
}

async function renderReport() {
  if (!corp) return show('work');
  const today = Parse.iso(new Date());
  const [money, goals] = await Promise.all([allOf('money'), allOf('goals')]);
  const term = termAt(reportDate || today);
  const table = Numbers.statement(money, term);
  const land = Numbers.landing(table, today);
  const goal = goals.find(g => g.area === '法人' && g.source === 'sales' && g.from <= term.from && g.to === term.to);
  const n = v => Numbers.show(v, '円');
  const cell = (name, v) => el('div', {}, el('span', { className: 'meta', textContent: name }), el('strong', { textContent: v }));
  const move = days => { reportDate = Parse.iso(Parse.addDays(new Date(`${days < 0 ? term.from : term.to}T00:00`), days)); return render(); };
  const rate = v => `${Math.floor(v / goal.target * 100)}%`;
  const slash = s => s.slice(0, 7).replace('-', '/');
  const nodes = [
    el('div', { className: 'term' }, button('前の期', () => move(-1)), el('strong', { textContent: `${slash(term.from)} 〜 ${slash(term.to)}` }), button('次の期', () => move(1))),
    el('h2', { textContent: `期の累計（${corp.tax}）` }),
    el('div', { className: 'sums' }, cell('売上', n(table.sales.total)), cell('経費', n(table.cost.total)), cell('利益', n(table.profit.total)),
      ...(goal ? [cell(`売上目標 ${n(goal.target)}`, `達成率 ${rate(table.sales.total)}`)] : [])),
  ];
  if (!goal) nodes.push(button('この期の売上目標を決める', () => { area = '法人'; newGoal(term); }, 'wide'));
  if (term.to >= today) {
    nodes.push(el('h2', { textContent: '期末の着地見込み' }), ...(land ? [
      el('div', { className: 'sums' }, cell('売上', n(land.sales)), cell('経費', n(land.cost)), cell('利益', n(land.profit)),
        ...(goal ? [cell('売上目標に対して', rate(land.sales))] : [])),
      el('p', { className: 'hint', textContent: `先月までの${land.count}か月の平均が、期末まで続くと考えた場合の数字です。季節による増減は考えに入れていません。一度きりの大きな売上や経費があると、実際より多めに出ます。` }),
    ] : [el('p', { className: 'hint', textContent: '丸1か月分の記録がたまると表示します。' })]));
  }
  nodes.push(el('h2', { textContent: `月ごとの損益（円・${corp.tax}）` }), reportTable(table, today),
    button('決算月と税の扱いを直す', editCorp, 'quiet'));
  $('report-body').replaceChildren(...nodes);
}

$('corp-edit').addEventListener('click', guard(editCorp));
$('project-edit').addEventListener('click', () => editProject(projectOf({ project: projectId })));
$('memo-add').addEventListener('click', guard(async () => {
  const text = $('memo').value.trim();
  if (!text) return toast('メモを入れてください');
  const p = projectOf({ project: projectId });
  await store('readwrite', s => s.put({ ...p, log: [...p.log, { id: crypto.randomUUID(), on: Parse.iso(new Date()), text }] }), 'projects');
  $('memo').value = '';
  await render();
  toast('メモを残しました');
}));
