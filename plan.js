'use strict';

// 仕事の画面のうち、工程表の部分。工程は案件の記録の中（stages）に入れる。

const DAY_MS = 864e5;
const shiftDay = (s, n) => new Date(Weight.dayNo(s) * DAY_MS + n * DAY_MS).toISOString().slice(0, 10);
const stagesOf = p => [...(p.stages || [])].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
const stageLate = (s, today) => s.to < today && s.rate < 100;
const monthStart = (s, n = 0) => { const [y, m] = s.split('-').map(Number); return Parse.iso(new Date(y, m - 1 + n, 1)); };
const saveStages = (id, change) => {
  const p = projectOf({ project: id });
  return store('readwrite', s => s.put({ ...touch(p), stages: change(p.stages || []) }), 'projects');
};

// 工程の日数で重みを付けた、全体の進み具合。案件の進み具合と同じ10%きざみにする。
function planRate(p) {
  const days = s => Weight.dayNo(s.to) - Weight.dayNo(s.from) + 1;
  const all = p.stages.reduce((t, s) => t + days(s), 0);
  return Math.floor(p.stages.reduce((t, s) => t + days(s) * s.rate, 0) / all / 10) * 10;
}

function editStage(p, stage) {
  const today = Parse.iso(new Date());
  const d = { project: p ? p.id : '', name: '', rate: 0, move: '', ...stage };
  const from = input('始める日', 'date', d.from, v => { d.from = v; });
  const to = input('終える日', 'date', d.to, v => { d.to = v; });
  // 初めの値は、前の工程が終わった次の日から1週間。
  const guess = () => {
    if (stage) return;
    const last = stagesOf(projectOf(d) || {}).reduce((t, s) => (s.to > t ? s.to : t), '');
    d.from = from.querySelector('input').value = last ? shiftDay(last, 1) : today;
    d.to = to.querySelector('input').value = shiftDay(d.from, 6);
  };
  const choices = mineIn(area).filter(x => !closed(x));
  if (!d.project) d.project = choices[0].id;
  guess();
  const after = stage ? p.stages.filter(s => s.id !== stage.id && s.from > stage.to) : [];
  openForm(stage ? '工程を直す' : '工程を追加', [
    ...(p ? [] : [select('案件', choices.map(x => [x.id, x.name]), d.project, v => { d.project = v; guess(); })]),
    input('工程の名前', 'text', d.name, v => { d.name = v; }),
    el('div', { className: 'fields' }, from, to,
      select('進み具合', RATES, String(d.rate), v => { d.rate = Number(v); })),
    ...(after.length ? [select(`このあとの工程（${after.length}件）`, [['', '日付を変えない'], ['1', '終える日を変えた分だけ、一緒にずらす']], '', v => { d.move = v; })] : []),
    ...(stage ? [button('この工程の用件を作る', () => {
      $('form').close();
      edit({ id: crypto.randomUUID(), kind: 'タスク', area: p.area, project: p.id, title: stage.name, due: stage.to, time: '', done: false });
    }, 'wide')] : []),
  ], async () => {
    const { project, move, ...rest } = d;
    rest.name = rest.name.trim();
    if (!rest.name) return '工程の名前を入れてください';
    if (!rest.from || !rest.to || rest.to < rest.from) return '始める日と終える日を確かめてください';
    if (!stage) return void await saveStages(project, list => [...list, { id: crypto.randomUUID(), ...rest }]);
    const gap = move ? Weight.dayNo(rest.to) - Weight.dayNo(stage.to) : 0;
    const moving = new Set(after.map(s => s.id));
    await saveStages(project, list => list.map(s => {
      if (s.id === stage.id) return rest;
      return gap && moving.has(s.id) ? { ...s, from: shiftDay(s.from, gap), to: shiftDay(s.to, gap) } : s;
    }));
  }, stage && (() => saveStages(p.id, list => list.filter(s => s.id !== stage.id))));
}

// ---- 横棒 ----
// span は { from: 初めの日, days: 日数 }。どの行も左右の端がそろうので、縦に見比べられる。
const spot = (span, day) => (Weight.dayNo(day) - Weight.dayNo(span.from)) / span.days * 100;
const inside = (span, day) => day >= span.from && Weight.dayNo(day) < Weight.dayNo(span.from) + span.days;
const at = (className, left, width) => {
  const node = el('span', { className });
  node.style.left = `${left}%`;
  if (width !== undefined) node.style.width = `${width}%`;
  return node;
};
const mondays = span => Array.from({ length: span.days }, (_, n) => shiftDay(span.from, n)).filter(d => new Date(`${d}T00:00`).getDay() === 1);

function track(span, ...marks) {
  const today = Parse.iso(new Date());
  return el('span', { className: 'track', ariaHidden: 'true' },
    ...mondays(span).map(d => at('week', spot(span, d))), ...marks,
    ...(inside(span, today) ? [at('now', spot(span, today) + 50 / span.days)] : []));
}

// 目盛りは月曜の日付。期間が長いときは、重ならないように間引く。
function scale(span) {
  const weeks = mondays(span);
  const every = Math.ceil(weeks.length / 9);
  const shown = weeks.filter((d, n) => n % every === 0 && spot(span, d) < 95);
  return el('div', { className: 'scale', ariaHidden: 'true' }, ...shown.map((d, n) => {
    const [, m, day] = d.split('-').map(Number);
    const node = at('', spot(span, d));
    node.textContent = n === 0 || shown[n - 1].slice(0, 7) !== d.slice(0, 7) ? `${m}/${day}` : String(day);
    return node;
  }));
}

function stageRow(p, s, span) {
  const today = Parse.iso(new Date());
  const late = stageLate(s, today);
  const state = late ? '期限を過ぎています' : s.rate === 100 ? '終わり' : s.from > today ? 'これから' : `${s.rate}%`;
  const node = line({
    title: s.name, late, meta: `${shortDate(s.from)}〜${shortDate(s.to)}・${late ? `${s.rate}%・` : ''}${state}`, open: () => editStage(p, s),
  });
  if (span) {
    const left = Math.max(0, spot(span, s.from));
    const right = Math.min(100, spot(span, shiftDay(s.to, 1)));
    const reached = spot(span, s.from) + (spot(span, shiftDay(s.to, 1)) - spot(span, s.from)) * s.rate / 100;
    const kind = late ? ' over' : '';
    node.querySelector('.body').append(track(span, at(`plan${kind}`, left, right - left),
      ...(reached > left ? [at(`fill${kind}`, left, Math.min(right, reached) - left)] : [])));
  }
  return node;
}

const touches = (span, s) => s.to >= span.from && Weight.dayNo(s.from) < Weight.dayNo(span.from) + span.days;

// ---- 仕事 → 工程表 ----
let planMonth = 0; // 今月から何か月ずらして見ているか

function renderPlan(target, items) {
  const start = monthStart(Parse.iso(new Date()), planMonth);
  const end = monthStart(start, 2);
  const span = { from: start, days: Weight.dayNo(end) - Weight.dayNo(start) };
  const live = mineIn(area).filter(p => !closed(p));
  if (!live.length) {
    target.replaceChildren(el('p', { className: 'hint empty', textContent: '工程表は、案件ごとに工程を並べて見る画面です。先に、下の「案件を追加」から案件を入れてください。' }));
    return;
  }
  const move = n => () => { planMonth = n ? planMonth + n : 0; return render(); };
  const name = s => `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月`;
  const nodes = [el('div', { className: 'term' }, button('前の月', move(-1)),
    el('strong', { textContent: `${name(start)}〜${Number(shiftDay(end, -1).slice(5, 7))}月` }), button('次の月', move(1)))];
  if (planMonth) nodes.push(button('今月に戻る', move(0), 'quiet'));

  const cards = [];
  const without = [];
  for (const p of live) {
    const stages = stagesOf(p);
    const shown = stages.filter(s => touches(span, s));
    const due = p.due && inside(span, p.due) ? p.due : '';
    const dated = items.filter(i => i.project === p.id && !i.done && i.due && inside(span, i.due));
    if (!stages.length && !due && !dated.length) { without.push(projectRow(p)); continue; }
    const head = line({
      title: p.name,
      late: Boolean(p.due && p.due < Parse.iso(new Date())),
      meta: [`進捗${progressOf(p)}%`, p.due && `期限 ${shortDate(p.due)}`, dated.length && `用件${dated.length}件`].filter(Boolean).join('・'),
      open: guard(() => openProject(p)),
    });
    head.classList.add('head');
    if (due || dated.length) {
      const middle = d => spot(span, d) + 50 / span.days;
      head.querySelector('.body').append(track(span, ...dated.map(i => at('spot', middle(i.due))), ...(due ? [at('limit', middle(due))] : [])));
    }
    const rows = shown.map(s => stageRow(p, s, span));
    const other = stages.length - shown.length;
    const note = !stages.length ? '工程はまだありません' : other ? `ほかの工程${other}件は、この2か月の外です` : '';
    cards.push(el('div', { className: 'list gap' }, head, ...rows, ...(note ? [el('p', { className: 'hint inset', textContent: note })] : [])));
  }
  if (cards.length) {
    nodes.push(el('div', { className: 'plan-top' }, scale(span)), ...cards,
      el('p', { className: 'hint', textContent: '縦の線は今日、●は用件の期限、◆は案件の期限です。棒の濃いところが、進んだ分です。' }));
  } else nodes.push(el('p', { className: 'hint empty', textContent: '工程はまだありません。下の「工程を追加」から入れると、横棒で並びます。' }));
  nodes.push(...group('工程を決めていない案件', without));
  target.replaceChildren(...nodes);
}

// ---- 案件のページ ----
function projectPlan(p) {
  const stages = stagesOf(p);
  const add = button('工程を追加', () => editStage(p), 'wide');
  if (!stages.length) return [...group('工程', [], 'いつからいつまで何をするかを入れると、横棒で並びます。'), add];
  const first = stages[0].from;
  const last = stages.reduce((t, s) => (s.to > t ? s.to : t), '');
  const span = { from: first, days: Math.max(14, Weight.dayNo(last) - Weight.dayNo(first) + 1) };
  const rate = planRate(p);
  return [
    el('h2', { textContent: '工程' }), scale(span),
    el('div', { className: 'list' }, ...stages.map(s => stageRow(p, s, span))), add,
    // 本業の進捗率は見込みで決まるので、工程には合わせない。
    ...(rate !== p.rate && (p.area !== '本業' || !p.chance) ? [button(`案件の進捗率を、工程に合わせて${rate}%にする`, async () => {
      await store('readwrite', s => s.put({ ...projectOf({ project: p.id }), rate }), 'projects');
      await render();
      toast(`${rate}%にしました`);
    }, 'quiet')] : []),
  ];
}

// 終える日が7日以内か、過ぎてしまった工程を「今日」に出す。
const stagesSoon = (today, soon) => projects.filter(p => !closed(p)).flatMap(p => stagesOf(p)
  .filter(s => s.rate < 100 && s.from <= today && s.to <= soon)
  .map(s => {
    const late = stageLate(s, today);
    return line({
      title: s.name, late,
      meta: [personOf(p.owner)?.name || p.area, p.name, `${shortDate(s.to)}まで`, `${s.rate}%`, late && '期限を過ぎています'].filter(Boolean).join('・'),
      open: guard(() => openProject(p)),
    });
  }));
