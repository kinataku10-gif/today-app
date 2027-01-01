'use strict';

// 仕事の画面のうち、案件と数字の部分。

const STATES = ['進行中', '見込み', '止まっている', '終わり'];
const SOURCES = {
  add: '入れた数字を足していく',
  latest: 'その時点の合計を入れる',
  sales: '売上の記録から計算する',
  profit: '売上から経費を引いて計算する',
  fees: '案件の計上済みの手数料から計算する',
};
const RATES = Array.from({ length: 11 }, (_, n) => [String(n * 10), `${n * 10}%`]);
const isAuto = goal => ['sales', 'profit', 'fees'].includes(goal.source);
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

// 見込みの度合い。A がいちばん高い。
const CHANCES = ['A', 'B', 'C', 'D', ''];
const DONE = '済'; // 手数料がすべて入った案件。クロージング（法人は計上）の「済み」と、いつもそろえる。
const lastStep = a => (a === '本業' ? 'closing' : 'sales');
// 最後の段階まで済んだ形にする。月が空か先の月なら今月にし、途中の段階も済みにする。
function finish(steps, a) {
  const key = lastStep(a), now = thisMonth();
  const end = steps[key] && steps[key] <= now ? steps[key] : now;
  const next = { ...steps, [key]: end, [`${key}Done`]: true };
  if (a === '本業') for (const k of ['contract', 'exclusive']) if (next[k]) Object.assign(next, { [k]: next[k] > end ? end : next[k], [`${k}Done`]: true });
  return next;
}
const chanceName = c => c || '未定';
// 見込みの度合いごとの進捗率。本人がアプリの中で変えられる。
const DEFAULT_GRADES = { A: 80, B: 60, C: 40, D: 20 };
const gradeNow = () => ({ ...DEFAULT_GRADES, ...grades });
const gradeText = () => ['A', 'B', 'C', 'D'].map(c => `${c} ${gradeNow()[c]}%`).join('、');
// 本業の進捗率は見込みの度合いで決まり、「済」は100%。見込みが未定なら、前に入れた数字のまま。
const progressOf = p => (p.chance === DONE ? 100 : p.area !== '本業' ? p.rate : p.chance ? gradeNow()[p.chance] : p.rate);

function editGrades() {
  const d = Object.fromEntries(['A', 'B', 'C', 'D'].map(c => [c, String(gradeNow()[c])]));
  openForm('見込みごとの進捗率', [
    el('div', { className: 'fields' }, ...['A', 'B', 'C', 'D'].map(c => {
      const node = input(`見込み${c}（%）`, 'text', d[c], v => { d[c] = v; });
      node.querySelector('input').inputMode = 'numeric';
      return node;
    })),
    el('p', { className: 'hint', textContent: '変えると、すべての案件の進捗率と、見込みを掛けた金額が変わります。「済」は100%のままです。' }),
  ], async () => {
    const n = ['A', 'B', 'C', 'D'].map(c => Numbers.read(d[c].replace(/[%％]/g, '')));
    if (n.some(v => v === null || v < 0 || v > 100 || !Number.isInteger(v))) return '0から100までの数字で入れてください';
    if (n.some((v, k) => k && v > n[k - 1])) return 'AからDへ、だんだん小さくなるように入れてください';
    await store('readwrite', s => s.put({ id: 'grades', A: n[0], B: n[1], C: n[2], D: n[3] }), 'settings');
  });
}

const thisMonth = () => Parse.iso(new Date()).slice(0, 7);
const monthText = m => `${m.slice(0, 4)}年${Number(m.slice(5))}月`;
const isMonth = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
// 部下のページで入れた案件には、その人の id が入っている。自分の案件は空。
const ownerOf = p => personOf(p.owner)?.id || '';
const mineIn = a => projects.filter(p => p.area === a && !ownerOf(p));

// 月と、予定か済みかを並べた2つの欄。済みにして月が空なら、今月を入れる。
function monthFields(name, d, key) {
  const month = input(name, 'month', d[key] || '', v => { d[key] = v; });
  month.querySelector('input').placeholder = '例：2027-03';
  const state = select('状況', [['', '予定'], ['1', '済み']], d[`${key}Done`] ? '1' : '', v => {
    d[`${key}Done`] = Boolean(v);
    if (v && !d[key]) d[key] = month.querySelector('input').value = thisMonth();
  });
  return [month, state];
}

function editProject(p) {
  const d = { about: '', chance: '', ...p };
  const steps = { ...p.steps };
  const was = { sell: 0, buy: 0, middle: 0, sales: 0, ...p.fees };
  const fee = Object.fromEntries(Object.keys(was).map(k => [k, was[k] ? Numbers.show(was[k]) : '']));
  const who = personOf(d.owner);
  const money = (name, key) => numberInput(name, fee[key], v => { fee[key] = v; setRest(); });
  const rest = el('p', { className: 'hint both' });
  const setRest = () => {
    const total = Numbers.read(fee.buy) || 0, part = Numbers.read(fee.middle) || 0;
    rest.hidden = !(part && total > part);
    rest.textContent = `クロージングのときの残りは${Numbers.show(total - part, '円')}です`;
  };
  setRest();
  const first = input('初接触（月）', 'month', steps.first || '', v => { steps.first = v; });
  const main = el('div', {},
    el('p', { className: 'hint', textContent: `進捗率は見込みで決まります（${gradeText()}、済 100%）。「済」にすると、手数料はすべて計上済みになります。中間報酬だけが入ったときは、独占交渉を「済み」にします。` }),
    el('h3', { textContent: '時期（月まで）' }),
    el('div', { className: 'fields' }, first, el('span'), ...Numbers.STEPS.flatMap(x => monthFields(x.name, steps, x.key))),
    el('h3', { textContent: '手数料（円）' }),
    el('div', { className: 'fields' }, money('売り側', 'sell'), money('買い側の合計', 'buy'), money('うち中間報酬', 'middle'), rest),
    el('p', { className: 'hint', textContent: '中間報酬は独占交渉の月に、そのほかはクロージングの月に計上します。' }));
  const sales = el('div', {}, el('h3', { textContent: '売上' }),
    el('div', { className: 'fields' }, money('金額（円）', 'sales'), el('span'), ...monthFields('計上する月', steps, 'sales')));
  const rate = select('進捗率', RATES, String(d.rate), v => { d.rate = Number(v); });
  const setArea = () => { main.hidden = d.area !== '本業'; sales.hidden = rate.hidden = d.area === '本業'; };
  setArea();

  openForm(`${who ? `${who.name}さんの` : ''}案件を${p.createdAt ? '直す' : '追加'}`, [
    input('案件の名前', 'text', d.name, v => { d.name = v; }),
    textArea('案件の内容', d.about, v => { d.about = v; }, 3),
    el('div', { className: 'fields' },
      ...(who ? [] : [select('区分', WORK_AREAS.map(a => [a, a]), d.area, v => { d.area = v; setArea(); })]),
      select('既存か新規か', [['既存', '既存'], ['新規', '新規']], d.type, v => { d.type = v; }),
      select('状況', STATES.map(s => [s, s]), d.state, v => { d.state = v; }),
      select('見込み', ['A', 'B', 'C', 'D', DONE, ''].map(c => [c, { [DONE]: '済（100%）', A: 'A（高い）', D: 'D（低い）' }[c] || chanceName(c)]), d.chance, v => { d.chance = v; }), rate,
      input('期限', 'date', d.due, v => { d.due = v; })),
    main, sales,
  ], async () => {
    d.name = d.name.trim();
    d.about = d.about.trim();
    if (!d.name) return '案件の名前を入れてください';
    const fees = {};
    for (const [k, name] of [['sell', '売り側の手数料'], ['buy', '買い側の手数料の合計'], ['middle', '中間報酬'], ['sales', '売上']]) {
      fees[k] = fee[k].trim() ? Numbers.read(fee[k]) : 0;
      if (fees[k] === null || fees[k] < 0) return `${name}を読み取れません。300万 や 1,200,000 のように入れてください`;
    }
    // 見込みの「済」と最後の段階の「済み」は、どちらを変えても、もう片方をそろえる。
    const end = `${lastStep(d.area)}Done`;
    const closedNow = d.chance !== (p.chance || '') ? d.chance === DONE : Boolean(steps[end]);
    if (fees.middle > fees.buy) return '中間報酬が、買い側の合計より大きくなっています。合計には中間報酬も含めてください';
    const after = closedNow ? finish(steps, d.area) : { ...steps, [end]: false };
    const keys = d.area === '本業' ? ['first', ...Numbers.STEPS.map(x => x.key)] : ['sales'];
    if (keys.some(k => after[k] ? !isMonth(after[k]) : after[`${k}Done`])) return '時期は、2027-03 のように年と月で入れてください';
    const months = keys.map(k => after[k]).filter(Boolean);
    if (months.some((m, n) => n && m < months[n - 1])) return '時期の順番を確かめてください。初接触、契約、独占交渉、クロージングの順です';
    d.fees = fees;
    d.steps = after;
    if (closedNow) d.chance = DONE;
    else if (d.chance === DONE) d.chance = '';
    // 区分を変えたら、つながっている用件も同じ区分にそろえる。
    if (p.createdAt && d.area !== p.area) await relink(p.id, i => ({ ...i, area: d.area }));
    await store('readwrite', s => s.put(touch({ createdAt: Date.now(), ...d })), 'projects');
    if (!who) area = d.area;
  }, p.createdAt && (async () => {
    await relink(p.id, i => ({ ...i, project: '' }));
    await store('readwrite', s => s.delete(p.id), 'projects');
    if (who) return openPerson(who);
    part = '案件';
    await show('work');
  }));
}

async function relink(id, change) {
  const linked = (await allOf('items')).filter(i => i.project === id);
  await store('readwrite', s => { for (const i of linked) s.put(change(i)); });
}

const newProject = (owner = '') => editProject({
  id: crypto.randomUUID(), owner, area: owner ? '本業' : area, name: '', type: '既存', state: '進行中', rate: 0, due: '', log: [],
});

const openProject = p => {
  if (projectId !== p.id) $('memo').value = '';
  projectId = p.id;
  return show('project');
};

function projectRow(p, { showArea = false } = {}) {
  const today = Parse.iso(new Date());
  const late = Boolean(p.due && p.due < today && !closed(p));
  const fees = Numbers.fees(p);
  const node = line({
    title: p.name,
    late,
    meta: [showArea && (personOf(p.owner)?.name || p.area), p.state, p.chance && `見込み${p.chance}`, `進捗${progressOf(p)}%`, fees.total && `${p.area === '本業' ? '手数料' : '売上'} ${Numbers.show(fees.total, '円')}（達成${fees.rate}%）`, p.due && `期限 ${shortDate(p.due)}`, late && '期限を過ぎています'].filter(Boolean).join('・'),
    open: guard(() => openProject(p)),
  });
  node.querySelector('.body').append(bar(progressOf(p), 100, `${p.name}の進捗率`));
  return node;
}

function renderProjects(target) {
  const mine = mineIn(area);
  const live = mine.filter(p => !closed(p));
  const old = mine.filter(closed);
  const nodes = mine.length ? [button('案件管理表を見る', () => openLedger(''), 'main wide')] : [];
  nodes.push(...['既存', '新規'].flatMap(t => group(`${t}の案件`, live.filter(p => p.type === t).map(p => projectRow(p)))));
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
  $('project-meta').textContent = [personOf(p.owner) ? `${personOf(p.owner).name}さんの案件` : p.area, p.type, p.state, `見込み${chanceName(p.chance)}`, p.due && `期限 ${shortDate(p.due)}`].filter(Boolean).join('・');
  $('project-back').textContent = personOf(p.owner) ? `${personOf(p.owner).name}さんのページに戻る` : '仕事に戻る';
  $('project-about').textContent = p.about || '';
  $('project-about').hidden = !p.about;
  $('project-rate').replaceChildren(el('span', { className: 'meta', textContent: '進捗率' }), bar(progressOf(p), 100, '進捗率'), el('span', { textContent: `${progressOf(p)}%` }));
  $('project-fees').replaceChildren(...stepNodes(p), ...feeNodes(p));
  $('project-plan').replaceChildren(...projectPlan(p));
  const memos = [...p.log].sort((a, b) => b.on.localeCompare(a.on)).map(m => line({ title: m.text, meta: shortDate(m.on), open: () => editMemo(p, m) }));
  $('memo-list').replaceChildren(...(memos.length ? [el('div', { className: 'list' }, ...memos)] : []));
  $('project-items').replaceChildren(
    ...group('この案件の用件', live.map(i => (isLong(i) ? stepRow(i) : row(i))), 'まだありません。下の「用件を追加」から入れてください。'),
    ...(done.length ? [el('details', {}, el('summary', { textContent: `終わった用件（${done.length}件）` }),
      el('div', { className: 'list' }, ...done.map(i => row(i))))] : []));
}

// 案件のページに出す段階。印を付けると済みになる。
function stepNodes(p) {
  if (p.area !== '本業') return [];
  const now = thisMonth();
  const steps = { ...p.steps };
  const row = x => {
    const month = steps[x.key], done = Boolean(steps[`${x.key}Done`]);
    const late = Boolean(month && !done && month < now && !closed(p));
    return line({
      title: x.name, late,
      meta: [month ? `${monthText(month)}${done ? 'に済み' : 'の予定'}` : done ? '済み' : '時期は未定', late && '予定の月を過ぎています'].filter(Boolean).join('・'),
      check: async on => {
        // 済みにしたときは今月にする。違う月なら、あとで直してもらう。
        const next = { ...steps, [`${x.key}Done`]: on, ...(on ? { [x.key]: now } : {}) };
        const fresh = projectOf({ project: p.id });
        const last = x.key === 'closing';
        // 戻したときは、済にする前の見込みに戻す。
        const chance = !last ? fresh.chance : on ? DONE : fresh.chanceBefore || '';
        await store('readwrite', s => s.put({ ...touch(fresh), chance, ...(last && on ? { chanceBefore: fresh.chance } : {}), steps: last && on ? finish(steps, p.area) : next }), 'projects');
        await render();
        toast(on ? `${x.name}を${monthText(now)}に済みにしました。月が違うときは「案件を直す」で変えられます` : `${x.name}を予定に戻しました`);
      },
      open: () => editProject(p),
    });
  };
  const nodes = Numbers.STEPS.map(x => { const n = row(x); n.querySelector('input').checked = Boolean(steps[`${x.key}Done`]); return n; });
  return group(`段階${steps.first ? `（初接触 ${monthText(steps.first)}）` : ''}`, nodes);
}

// 案件のページに出す、手数料（法人は売上）の内訳。
function feeNodes(p) {
  const f = Numbers.fees(p);
  const name = p.area === '本業' ? '手数料' : '売上';
  if (!f.total) return [el('h2', { textContent: name }), el('p', { className: 'hint', textContent: `金額はまだ入っていません。「案件を直す」から入れると、達成率が出ます。` })];
  const yen = n => Numbers.show(n, '円');
  const state = x => (x.done ? `${monthText(x.on)}に計上` : x.on ? `${monthText(x.on)}の予定` : '時期は未定');
  const row = (title, v, className = '') => el('div', { className }, el('span', { className: 'meta', textContent: title }), el('strong', { textContent: v }));
  const buy = p.fees.buy && p.area === '本業';
  return [
    el('h2', { textContent: `${name}（達成率 ${f.rate}%）` }), bar(f.done, f.total, `${name}の達成率`),
    el('div', { className: 'sums' },
      ...f.parts.filter(x => !x.buy).map(x => row(`${x.name}・${state(x)}`, yen(x.amount))),
      ...(buy ? [row('買い側の合計', yen(p.fees.buy)), ...f.parts.filter(x => x.buy).map(x => row(`うち${x.name}・${state(x)}`, yen(x.amount), 'sub'))] : []),
      row('合計', yen(f.total)), row('計上済み', yen(f.done)), row('まだの分', yen(f.total - f.done))),
  ];
}

// ---- 案件管理表 ----
let ledgerOwner = ''; // '' は自分、'*' は部下全員、それ以外はその人の id
let ledgerPart = '一覧表';
let ledgerYear = 0; // 今年から何年ずらして見ているか
const openLedger = owner => { ledgerOwner = owner; ledgerYear = 0; return show('ledger'); };
// 計上済みの手数料を、売上の記録と同じ形にして、目標の計算に使う。
const feeMoney = owner => projects.filter(p => p.area === '本業' && ownerOf(p) === owner)
  .flatMap(p => Numbers.fees(p).parts).filter(x => x.done).map(x => ({ type: '売上', on: `${x.on}-01`, amount: x.amount }));

async function renderLedger() {
  const everyone = ledgerOwner === '*';
  const who = personOf(ledgerOwner);
  if (ledgerOwner && !everyone && !who) return show('work');
  const main = Boolean(ledgerOwner) || area !== '法人';
  const list = everyone ? projects.filter(ownerOf) : who ? projects.filter(p => p.owner === who.id) : mineIn(main ? '本業' : '法人');
  const name = main ? '手数料' : '売上';
  $('ledger-back').textContent = who ? `${who.name}さんのページに戻る` : '仕事に戻る';
  $('ledger-title').textContent = `案件管理表（${everyone ? '部下全員' : who ? `${who.name}さん` : main ? '本業・自分' : '法人'}）`;

  // 終わった案件は、計上しなかった分を合計に入れない。
  const view = list.map(p => {
    const f = Numbers.fees(p);
    return { p, f, total: closed(p) ? f.done : f.total };
  });
  const sum = (rows, pick) => rows.reduce((t, x) => t + pick(x), 0);
  const rateOf = (done, total) => (total ? `${Math.floor(done / total * 100)}%` : '−');
  const yen = n => (n ? Numbers.show(n) : '−');
  const total = sum(view, x => x.total), done = sum(view, x => x.f.done);
  const left = chance => sum(view.filter(x => !closed(x.p) && (x.p.chance || '') === chance), x => x.f.total - x.f.done);
  const cell = (title, v) => el('div', {}, el('span', { className: 'meta', textContent: title }), el('strong', { textContent: v }));
  const nodes = [el('div', { className: 'tabs', role: 'group', ariaLabel: '見る内容' }, ...['一覧表', '月ごとの予定'].map(t => {
    const b = button(t, () => { ledgerPart = t; return render(); });
    b.ariaPressed = String(ledgerPart === t);
    return b;
  })), el('div', { className: 'sums gap' },
    cell(`${name}の合計`, Numbers.show(total, '円')), cell('計上済み', `${Numbers.show(done, '円')}（達成率 ${rateOf(done, total)}）`),
    ...(main && total > done ? [cell('見込みを掛けた金額', Numbers.show(Math.round(sum(view.filter(x => !closed(x.p)), x => (x.f.total - x.f.done) * progressOf(x.p) / 100) + done), '円'))] : []),
    ...CHANCES.filter(left).map(c => cell(`これから・見込み${chanceName(c)}`, Numbers.show(left(c), '円'))))];

  const goalNodes = [];
  if (main && !everyone) {
    const goals = (await allOf('goals')).filter(g => g.source === 'fees' && (g.owner || '') === ledgerOwner).sort((a, b) => a.to.localeCompare(b.to));
    goalNodes.push(el('h2', { textContent: '手数料の目標' }), ...goals.map(g => goalCard(g, feeMoney(ledgerOwner))),
      button('手数料の目標を決める', () => newGoal(null, { owner: ledgerOwner }), 'wide'));
  }
  if (ledgerPart === '月ごとの予定') return $('ledger-body').replaceChildren(...nodes, ...monthNodes(list, name, everyone), ...goalNodes);

  const money = main ? [['売り側', f => f.sell], ['買い側', f => f.buy], ['うち中間報酬', f => f.middle]] : [];
  const times = main ? [{ key: 'first', short: '初接触' }, ...Numbers.STEPS] : [{ key: 'sales', short: '計上する月' }];
  const heads = ['案件', '見込み', '進捗率', `${name}の合計`, '計上済み', '達成率', ...money.map(([t]) => t), ...times.map(x => x.short), '状況', '期限'];
  const short = (p, x) => { const m = p.steps?.[x.key]; return m ? `${m.slice(2, 4)}/${Number(m.slice(5))}${p.steps[`${x.key}Done`] ? ' 済' : ''}` : '−'; };
  const td = (v, className = '') => el('td', { textContent: v, className });
  const row = ({ p, f }) => {
    const b = button(p.name, () => openProject(p), 'quiet');
    return el('tr', {}, el('th', { scope: 'row' }, b), td(chanceName(p.chance)), td(`${progressOf(p)}%`), td(yen(f.total)), td(yen(f.done)), td(rateOf(f.done, f.total)),
      ...money.map(([, pick]) => td(yen(pick({ sell: 0, buy: 0, middle: 0, ...p.fees })))), ...times.map(x => td(short(p, x))), td(p.state), td(p.due ? shortDate(p.due) : '−'));
  };
  const head = (title, rows) => el('tr', { className: 'strong part' }, el('th', { scope: 'rowgroup', textContent: title }), td(''), td(''), td(yen(sum(rows, x => x.total))), td(yen(sum(rows, x => x.f.done))), td(rateOf(sum(rows, x => x.f.done), sum(rows, x => x.total))), ...money.map(() => td('')), ...times.map(() => td('')), td(''), td(''));
  const live = view.filter(x => !closed(x.p)), old = view.filter(x => closed(x.p));
  const parts = everyone ? people.map(x => [x.name, view.filter(v => v.p.owner === x.id)]) : [['進んでいる案件', live], ['終わった案件', old]];
  nodes.push(el('h2', { textContent: '案件ごとの状況（円）' }), list.length
    ? el('div', { className: 'scroll', tabIndex: 0, role: 'region', ariaLabel: '案件管理表' }, el('table', { className: 'ledger' },
      el('thead', {}, el('tr', {}, ...heads.map(t => el('th', { scope: 'col', textContent: t })))),
      el('tbody', {}, ...parts.filter(([, rows]) => rows.length).flatMap(([t, rows]) => [head(t, rows), ...rows.map(row)]))))
    : el('p', { className: 'hint', textContent: '案件はまだありません。' }));
  nodes.push(el('p', { className: 'hint', textContent: `横に動かすと続きが見えます。案件の名前を押すと直せます。達成率は、${name}の合計のうち計上が済んだ割合です。終わった案件で計上しなかった分は、合計に入れていません。${main ? '「見込みを掛けた金額」は、計上済みの分に、これからの分へ進捗率を掛けたものを足した目安です。' : ''}` }), ...goalNodes,
    ...(main ? [button(`見込みごとの進捗率を変える（${gradeText()}、済 100%）`, editGrades, 'quiet')] : []));
  $('ledger-body').replaceChildren(...nodes);
}

// 月ごとの予定。その月に済む段階と、計上する金額を見込みの度合いごとに出す。
function monthNodes(list, name, everyone) {
  const now = thisMonth();
  const year = Number(now.slice(0, 4)) + ledgerYear;
  const move = n => () => { ledgerYear += n; return render(); };
  const events = list.flatMap(p => {
    const parts = Numbers.fees(p).parts;
    const steps = p.area === '本業' ? Numbers.STEPS : [{ key: 'sales', name: '売上' }];
    return steps.map(x => ({
      p, x, month: p.steps?.[x.key] || '', done: Boolean(p.steps?.[`${x.key}Done`]),
      amount: parts.filter(f => f.key === x.key).reduce((t, f) => t + f.amount, 0),
    }));
  }).filter(e => e.done || !closed(e.p));
  const sum = rows => rows.reduce((t, e) => t + e.amount, 0);
  const byChance = rows => CHANCES.map(c => [c, sum(rows.filter(e => !e.done && (e.p.chance || '') === c))]).filter(([, n]) => n);
  const months = Array.from({ length: 12 }, (_, n) => `${year}-${String(n + 1).padStart(2, '0')}`).map(month => {
    const rows = events.filter(e => e.month === month);
    return { month, rows, total: sum(rows), done: sum(rows.filter(e => e.done)) };
  });
  const most = Math.max(1, ...months.map(m => m.total));
  const total = sum(months.flatMap(m => m.rows)), done = sum(months.flatMap(m => m.rows).filter(e => e.done));
  const row = e => {
    const late = !e.done && e.month < now;
    return line({
      title: `${e.x.name}　${e.p.name}`, late,
      meta: [everyone && personOf(e.p.owner).name, e.done ? '済み' : `予定・見込み${chanceName(e.p.chance)}`, e.amount && `${name} ${Numbers.show(e.amount, '円')}`, late && '予定の月を過ぎています'].filter(Boolean).join('・'),
      open: guard(() => openProject(e.p)),
    });
  };
  const unset = events.filter(e => !e.month && !e.done && (e.amount || e.x.key === 'contract'));
  return [
    el('div', { className: 'term' }, button('前の年', move(-1)), el('strong', { textContent: `${year}年` }), button('次の年', move(1))),
    el('p', { className: 'hint', textContent: `${year}年の${name}は、予定を含めて${Numbers.show(total, '円')}、うち計上済みが${Numbers.show(done, '円')}です。濃い棒が計上済み、薄い棒がこれからの分です。` }),
    ...months.map(m => el('details', { className: 'month', open: m.month === now || (m.month > now && m.rows.length > 0 && m.month <= shiftDay(`${now}-01`, 92).slice(0, 7)) },
      el('summary', {}, el('span', { className: 'month-line' },
        el('span', { className: 'month-head' }, el('span', { textContent: `${Number(m.month.slice(5))}月${m.month === now ? '（今月）' : ''}` }),
          el('span', { className: 'meta', textContent: [m.rows.length && `${m.rows.length}件`, m.total && Numbers.show(m.total, '円')].filter(Boolean).join('・') || '予定なし' })),
        ...(m.total ? [el('span', { className: 'track', ariaHidden: 'true' }, at('plan', 0, m.total / most * 100), ...(m.done ? [at('fill', 0, m.done / most * 100)] : []))] : []))),
      ...(byChance(m.rows).length ? [el('p', { className: 'hint', textContent: `これからの分：${byChance(m.rows).map(([c, n]) => `見込み${chanceName(c)} ${Numbers.show(n, '円')}`).join('、')}` })] : []),
      ...(m.rows.length ? [el('div', { className: 'list' }, ...m.rows.map(row))] : [el('p', { className: 'hint', textContent: 'この月の予定はありません。' })]))),
    ...fold('時期が決まっていないもの', unset.map(row)),
  ];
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
  const sources = Object.entries(SOURCES).filter(([k]) => (d.owner ? k === 'fees' : d.area === '法人' ? k !== 'fees' : k !== 'sales' && k !== 'profit'));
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

function newGoal(term, fees) {
  const now = new Date();
  const year = now.getFullYear() + (now.getMonth() === 11 ? 1 : 0); // 12月に作る目標は翌年分とみなす。
  const { from, to } = term || (area === '法人' && corp && !fees ? termAt(Parse.iso(now)) : { from: `${year}-01-01`, to: `${year}-12-31` });
  editGoal({
    id: crypto.randomUUID(), area, name: term ? '売上目標' : fees ? '手数料の目標' : '', target: 0, unit: '円',
    source: fees ? 'fees' : area === '法人' ? 'sales' : 'add', from, to, logs: [], ...(fees ? { area: '本業', owner: fees.owner } : {}),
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
  const mine = goals.filter(g => g.area === area && !g.owner).sort((a, b) => a.to.localeCompare(b.to) || a.createdAt - b.createdAt);
  target.replaceChildren(
    el('h2', { textContent: '目標' }),
    ...(mine.length ? mine.map(g => goalCard(g, g.source === 'fees' ? feeMoney('') : money)) : [el('p', { className: 'hint', textContent: 'まだありません。名前、目標の数字、期限を入れると、今の進み具合を計算します。' })]),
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
$('project-back').addEventListener('click', guard(() => { const who = personOf(projectOf({ project: projectId })?.owner); return who ? openPerson(who) : show('work'); }));
$('ledger-back').addEventListener('click', guard(() => { const who = personOf(ledgerOwner); return who ? openPerson(who) : show('work'); }));
$('project-edit').addEventListener('click', () => editProject(projectOf({ project: projectId })));
$('memo-add').addEventListener('click', guard(async () => {
  const text = $('memo').value.trim();
  if (!text) return toast('メモを入れてください');
  const p = projectOf({ project: projectId });
  await store('readwrite', s => s.put({ ...touch(p), log: [...p.log, { id: crypto.randomUUID(), on: Parse.iso(new Date()), text }] }), 'projects');
  $('memo').value = '';
  await render();
  toast('メモを残しました');
}));
