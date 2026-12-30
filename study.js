'use strict';

// 個人の画面のうち、資格の勉強の部分。

// 時間とペースの計算。画面には触らない。
const Study = (() => {
  // 「90」「90分」「1時間30分」「1.5時間」「1時間半」を分にする。読めないときは null。
  function minutes(text) {
    const s = Parse.clean(String(text));
    const m = s.match(/^(?:(\d+(?:\.\d+)?)時間(半)?)?(?:(\d+)分?)?$/);
    if (!m || !s) return null;
    const n = Math.round((Number(m[1] || 0) + (m[2] ? 0.5 : 0)) * 60) + Number(m[3] || 0);
    return n <= 1440 ? n : null;
  }
  const show = n => {
    const h = Math.floor(n / 60), m = Math.round(n % 60);
    return [h && `${h.toLocaleString('ja-JP')}時間`, (m || !h) && `${m}分`].filter(Boolean).join('');
  };
  const monday = today => {
    const d = new Date(`${today}T00:00`);
    return Parse.iso(Parse.addDays(d, -((d.getDay() + 6) % 7)));
  };
  const time = (s, from = '', to = '9999') => s.logs.reduce((t, l) => (l.on >= from && l.on <= to ? t + l.min : t), 0);
  const reached = (s, u) => Math.min(u.total, Math.max(0, u.base + s.logs.reduce((t, l) => (l.unit === u.id ? t + l.count : t), 0)));
  const daysLeft = (s, today) => (s.exam ? Weight.dayNo(s.exam) - Weight.dayNo(today) : null);
  // 残りを、試験の前日までで割る。試験まで60日以内なら1日あたり、それより先なら1週間あたりで出す。
  const pace = (left, days) => (days <= 60 ? { name: '1日', n: left / days } : { name: '週', n: left / days * 7 });

  // 「簿記を30分勉強した」「昨日は簿記の勉強を1時間半やった」のように、済んだ勉強だけを記録とみなす。
  function spoken(text, today) {
    const s = Parse.clean(text).replace(/[、,。]/g, '');
    const when = '(?:(今日|今朝|昨日|きのう|一昨日|おととい)(?:は|に|の)?)?';
    const long = '((?:\\d+(?:\\.\\d+)?時間半?)?(?:\\d+分)?)(?:間)?(?:ほど|くらい|ぐらい)?';
    const m = s.match(new RegExp(`^${when}(?:(.{1,20}?)(?:を|の|で))?${long}(?:勉強|学習)を?(?:した|しました|していた)$`))
      || s.match(new RegExp(`^${when}(?:(.{1,20}?)の?)?(?:勉強|学習)[をは]?${long}(?:した|しました|やった|やりました|だった|でした)$`));
    const min = m && minutes(m[3]);
    if (!min) return null;
    const back = { 昨日: 1, きのう: 1, 一昨日: 2, おととい: 2 }[m[1]] || 0;
    return { on: Parse.iso(Parse.addDays(new Date(`${today}T00:00`), -back)), min, name: m[2] || '' };
  }
  // 「2027-01-04〜2027-01-30 過去問を中心に 平日60分 土日2時間」を、期間の計画として読む。読めないときは null。
  function phase(line) {
    const s = line.normalize('NFKC').replace(/^\s*[-*・]\s*/, '').trim();
    const date = '(\\d{4})[-/年](\\d{1,2})[-/月](\\d{1,2})日?';
    const m = s.match(new RegExp(`^${date}\\s*(?:[〜~–−ー-]|から)\\s*${date}(?:まで)?[\\s、:]+(.+)$`));
    if (!m) return null;
    const iso = (y, mo, d) => {
      const x = new Date(+y, mo - 1, +d);
      return x.getMonth() === mo - 1 && x.getDate() === +d ? Parse.iso(x) : '';
    };
    const from = iso(m[1], m[2], m[3]), to = iso(m[4], m[5], m[6]);
    if (!from || !to || to < from) return null;
    const time = {};
    const text = m[7].replace(/(平日|土日|休日)\s*((?:\d+(?:\.\d+)?時間半?)?(?:\d+分)?)/g, (all, day, long) => {
      if (!long) return all;
      time[day === '平日' ? 'weekday' : 'weekend'] = minutes(long);
      return ' ';
    }).replace(/[\s、,]+$/, '').replace(/\s+/g, ' ').trim();
    return text ? { from, to, text, weekday: time.weekday || 0, weekend: time.weekend || 0 } : null;
  }
  const phaseOn = (s, day) => (s.phases || []).filter(p => p.from <= day && p.to >= day).sort((a, b) => a.from.localeCompare(b.from));
  const isRest = day => [0, 6].includes(new Date(`${day}T00:00`).getDay());
  const shift = (day, n) => Parse.iso(Parse.addDays(new Date(`${day}T00:00`), n));
  // 計画の目安。後から過去の日付で入れた計画を「足りない」と数えないように、入れた日より前は0にする。
  const target = (s, day) => phaseOn(s, day)
    .filter(p => day >= (p.addedOn || Parse.iso(new Date(s.createdAt))))
    .reduce((t, p) => t + (isRest(day) ? p.weekend : p.weekday), 0);
  // extras は、足りなかった分の振り分け。{ from: 足りなかった週の月曜, on: { 日付: 分 } }
  const extra = (s, day) => (s.extras || []).reduce((t, x) => t + (x.on[day] || 0), 0);
  const planned = (s, day) => target(s, day) + extra(s, day);
  const daysOf = week => Array.from({ length: 7 }, (_, n) => shift(week, n));
  const plannedIn = (s, days) => days.reduce((t, d) => t + planned(s, d), 0);

  // 週ごとの予定と実際。最初に予定か記録がある週から今週までの、新しい8週。
  function weeks(s, today) {
    const list = [];
    for (let week = monday(today), n = 0; n < 8; n += 1, week = shift(week, -7)) {
      const days = daysOf(week);
      list.push({ week, plan: plannedIn(s, days), done: time(s, days[0], days[6]) });
    }
    while (list.length > 1 && !list[list.length - 1].plan && !list[list.length - 1].done) list.pop();
    return list;
  }

  // 前の週に足りなかった分を、今週の残りの日に5分きざみで分ける案。all は勉強中のすべての資格で、1日の合計が上限を超えないようにする。
  function proposal(s, all, limit, today) {
    const now = monday(today), from = shift(now, -7), before = daysOf(from);
    if ((s.extras || []).some(x => x.from === from)) return null;
    const short = Math.floor((plannedIn(s, before) - time(s, before[0], before[6])) / 5) * 5;
    if (short < 15) return null;
    const days = daysOf(now).filter(d => d >= today && (!s.exam || d < s.exam)).map(day => {
      const plan = all.reduce((t, x) => t + planned(x, day), 0);
      const done = day === today ? all.reduce((t, x) => t + time(x, day, day), 0) : 0;
      const cap = isRest(day) ? limit.weekend : limit.weekday;
      return { day, plan, cap, room: Math.max(0, Math.floor((cap - Math.max(plan, done)) / 5) * 5), add: 0 };
    });
    let left = short;
    for (;;) {
      const open = days.filter(d => d.add < d.room);
      if (!left || !open.length) break;
      open.reduce((a, b) => (b.add / b.room < a.add / a.room ? b : a)).add += 5;
      left -= 5;
    }
    return { from, short, left, days: days.filter(d => d.add) };
  }
  return { phase, phaseOn, isRest, shift, target, extra, planned, daysOf, plannedIn, weeks, proposal, minutes, show, monday, time, reached, daysLeft, pace, spoken };
})();

const STUDY_STATES = ['勉強中', '休み中', '合格', '終わり'];
let studyId = '';
const studyName = s => s.name || '名前が未定の資格';
const activeStudies = () => studies.filter(s => s.state === '勉強中');
const saveStudy = s => store('readwrite', x => x.put(s), 'studies');
const amount = n => String(Math.ceil(n * 10) / 10);

const textBox = (name, value, placeholder, onChange, inputMode = '') => {
  const node = input(name, 'text', value, onChange);
  Object.assign(node.querySelector('input'), { placeholder, inputMode, autocomplete: 'off' });
  return node;
};
const whole = text => { const n = Numbers.read(String(text)); return n !== null && n >= 0 && Number.isInteger(n) ? n : null; };

function editStudy(s) {
  const d = s ? { ...s } : { id: crypto.randomUUID(), name: '', exam: '', sure: true, applyFrom: '', applyTo: '', applied: false, result: '', hours: 0, state: '勉強中', units: [], logs: [], phases: [] };
  let hours = d.hours ? String(d.hours) : '';
  openForm(s ? '資格を直す' : '資格を追加', [
    textBox('資格の名前（決まっていなければ空のまま）', d.name, '例：○○検定2級', v => { d.name = v; }),
    el('div', { className: 'fields' },
      input('試験日（未定なら空のまま）', 'date', d.exam, v => { d.exam = v; }),
      select('日程', [['1', '確定'], ['', '見込み']], d.sure ? '1' : '', v => { d.sure = Boolean(v); }),
      input('申込の開始', 'date', d.applyFrom, v => { d.applyFrom = v; }),
      input('申込の締切', 'date', d.applyTo, v => { d.applyTo = v; }),
      select('申込', [['', 'まだ'], ['1', '済み']], d.applied ? '1' : '', v => { d.applied = Boolean(v); }),
      input('合格発表', 'date', d.result, v => { d.result = v; })),
    textBox('目標の勉強時間（時間・なくてもかまいません）', hours, '例：200', v => { hours = v; }, 'numeric'),
    ...(s ? [select('状況', STUDY_STATES.map(x => [x, x]), d.state, v => { d.state = v; })] : []),
  ], async () => {
    d.hours = hours.trim() ? whole(hours) : 0;
    if (d.applyFrom && d.applyTo && d.applyTo < d.applyFrom) return '申込の開始と締切を確かめてください';
    if (d.hours === null) return '目標の勉強時間は、200 のように数字で入れてください';
    await saveStudy({ createdAt: Date.now(), ...d, name: d.name.trim() });
    studyId = d.id;
  }, s && (() => store('readwrite', x => x.delete(s.id), 'studies')));
}

// 申込の状況。締切が過ぎても「まだ」のままなら、確かめるように出す。
function applyState(s, today) {
  if (!s.applyFrom && !s.applyTo) return s.applied ? { text: '済み' } : null;
  if (s.applied) return { text: '済み' };
  if (s.applyTo && s.applyTo < today) return { text: '締切を過ぎています', alert: `申込は済んでいますか（締切 ${shortDate(s.applyTo)}）`, late: true };
  if (s.applyFrom && s.applyFrom > today) {
    const wait = Weight.dayNo(s.applyFrom) - Weight.dayNo(today);
    return { text: `${s.applyFrom.replaceAll('-', '/')}から`, alert: wait <= 7 && `申込は${shortDate(s.applyFrom)}から` };
  }
  const until = s.applyTo ? `${shortDate(s.applyTo)}まで` : '受付中';
  return { text: until, alert: `申込の受付中${s.applyTo ? `（${until}）` : ''}` };
}

function editUnit(s, u) {
  const logged = u ? Study.reached({ logs: s.logs }, { ...u, base: 0 }) : 0;
  const d = { id: u ? u.id : crypto.randomUUID(), name: u ? u.name : '', unit: u ? u.unit : '%', total: u ? String(u.total) : '100', now: u ? String(Study.reached(s, u)) : '0' };
  openForm(u ? '教材を直す' : '教材を追加', [
    textBox('教材や範囲の名前', d.name, '例：テキスト、過去問', v => { d.name = v; }),
    el('div', { className: 'fields' },
      textBox('全部でいくつ', d.total, '例：12', v => { d.total = v; }, 'numeric'),
      textBox('数え方', d.unit, '章、問、%など', v => { d.unit = v; }),
      textBox('今どこまで', d.now, '例：3', v => { d.now = v; }, 'numeric')),
  ], async () => {
    const total = whole(d.total), now = whole(d.now);
    if (!d.name.trim()) return '名前を入れてください';
    if (!total) return '全部でいくつあるかを、数字で入れてください';
    if (now === null || now > total) return '今どこまでかを、全部の数までで入れてください';
    await saveStudy(withEntry(s, 'units', { id: d.id, name: d.name.trim(), unit: d.unit.trim(), total, base: now - logged }));
  }, u && (() => saveStudy({ ...without(s, 'units', u.id), logs: s.logs.map(l => (l.unit === u.id ? { ...l, unit: '', count: 0 } : l)) })));
}

// 「テキスト 12章」のような行を読む。数がなければ、0〜100%で進み具合を付ける。
function readUnits(text) {
  return text.normalize('NFKC').split(/\r?\n/).map(l => l.replace(/^\s*[-*・]\s*/, '').trim()).filter(Boolean).map(l => {
    const m = l.match(/^(.+?)\s+(\d[\d,]*)\s*([^\d\s]{0,6})$/);
    const total = m ? Number(m[2].replaceAll(',', '')) : 0;
    return total ? { name: m[1], total, unit: m[3] } : { name: l, total: 100, unit: '%' };
  });
}

function editUnits(s) {
  let text = '';
  openForm('範囲や教材をまとめて追加', [
    textArea('1行に1つずつ', text, v => { text = v; }, 7),
    el('p', { className: 'hint', textContent: '例：「テキスト 12章」「過去問 300問」。数を書かなければ、0〜100%で進み具合を付けます。同じ名前のものは足しません。' }),
  ], async () => {
    const have = new Set(s.units.map(u => u.name));
    const fresh = readUnits(text).filter(u => !have.has(u.name) && have.add(u.name)).map(u => ({ id: crypto.randomUUID(), base: 0, ...u }));
    if (!fresh.length) return '新しく足すものがありません';
    await saveStudy({ ...s, units: [...s.units, ...fresh] });
  });
}

function editLog(s, l) {
  const today = Parse.iso(new Date());
  const d = { id: crypto.randomUUID(), on: today, unit: '', text: '', ...l, min: l && l.min ? String(l.min) : '', count: l && l.count ? String(l.count) : '' };
  const count = textBox('進んだ数', d.count, '例：1', v => { d.count = v; }, 'numeric');
  const setCount = () => { count.hidden = !d.unit; };
  setCount();
  openForm(l ? '勉強の記録を直す' : `勉強を記録（${studyName(s)}）`, [
    textBox('勉強した時間（分）', d.min, '例：30、1時間半', v => { d.min = v; }),
    el('div', { className: 'fields' }, input('日付', 'date', d.on, v => { d.on = v; }),
      ...(s.units.length ? [select('進んだ教材', [['', 'なし'], ...s.units.map(u => [u.id, u.name])], d.unit, v => { d.unit = v; setCount(); }), count] : [])),
    textArea('メモ（分からなかったことなど）', d.text, v => { d.text = v; }, 3),
  ], async () => {
    const min = d.min.trim() ? Study.minutes(d.min) : 0;
    const n = d.unit && d.count.trim() ? whole(d.count) : 0;
    if (min === null) return '時間を読み取れません。30 や 1時間半 のように入れてください';
    if (n === null) return '進んだ数は、数字で入れてください';
    if (!min && !n) return '時間か、進んだ数を入れてください';
    if (!d.on || d.on > today) return '日付を確かめてください';
    await saveStudy(withEntry(s, 'logs', { ...d, min, count: n, text: d.text.trim() }));
  }, l && (() => saveStudy(without(s, 'logs', l.id))));
  if (!l) $('form-body').querySelector('input').focus();
}

// ---- 期間ごとの計画 ----
function editPhase(s, p) {
  const d = { id: crypto.randomUUID(), from: Parse.iso(new Date()), to: '', text: '', ...p };
  const time = { weekday: p && p.weekday ? Study.show(p.weekday) : '', weekend: p && p.weekend ? Study.show(p.weekend) : '' };
  openForm(p ? '計画を直す' : '計画を追加', [
    textBox('この期間にやること', d.text, '例：過去問を中心に', v => { d.text = v; }),
    el('div', { className: 'fields' },
      input('始める日', 'date', d.from, v => { d.from = v; }),
      input('終える日', 'date', d.to, v => { d.to = v; }),
      textBox('平日の目安', time.weekday, '例：1時間', v => { time.weekday = v; }),
      textBox('土日の目安', time.weekend, '例：2時間', v => { time.weekend = v; })),
  ], async () => {
    if (!d.text.trim()) return 'やることを入れてください';
    if (!d.from || !d.to || d.to < d.from) return '始める日と終える日を確かめてください';
    const [weekday, weekend] = [time.weekday, time.weekend].map(t => (t.trim() ? Study.minutes(t) : 0));
    if (weekday === null || weekend === null) return '目安の時間は、60 や 1時間半 のように入れてください';
    await saveStudy(withEntry({ phases: [], ...s }, 'phases', { addedOn: Parse.iso(new Date()), ...d, text: d.text.trim(), weekday, weekend }));
  }, p && (() => saveStudy(without(s, 'phases', p.id))));
}

function editPhases(s) {
  let text = '';
  openForm('計画をまとめて追加', [
    textArea('1行に1つずつ', text, v => { text = v; }, 8),
    el('p', { className: 'hint', textContent: '例：「2027-04-01〜2027-04-30 テキストを1周 平日1時間 土日2時間」。目安の時間は書かなくてもかまいません。' }),
  ], async () => {
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const read = lines.map(Study.phase);
    const bad = read.indexOf(null);
    if (!lines.length) return '計画を入れてください';
    if (bad >= 0) return `${bad + 1}行目を読み取れません。日付と、やることを確かめてください`;
    const key = p => [p.from, p.to, p.text].join('|');
    const have = new Set((s.phases || []).map(key));
    const fresh = read.filter(p => !have.has(key(p)) && have.add(key(p))).map(p => ({ id: crypto.randomUUID(), addedOn: Parse.iso(new Date()), ...p }));
    if (!fresh.length) return '新しく足すものがありません';
    await saveStudy({ ...s, phases: [...(s.phases || []), ...fresh] });
  });
}

function phaseNodes(s, today) {
  const row = p => line({
    title: p.text,
    meta: [`${shortDate(p.from)}〜${shortDate(p.to)}`, p.from <= today && p.to >= today && '今はここ',
      p.weekday && `平日${Study.show(p.weekday)}`, p.weekend && `土日${Study.show(p.weekend)}`].filter(Boolean).join('・'),
    open: () => editPhase(s, p),
  });
  const all = [...(s.phases || [])].sort((a, b) => a.from.localeCompare(b.from));
  return [
    ...group('計画', all.filter(p => p.to >= today).map(row), '「いつからいつまで、何をするか」を入れると、その日にやることが「今日」に出ます。'),
    ...fold('終わった計画', all.filter(p => p.to < today).map(row)),
    el('div', { className: 'row' }, button('計画を1つ追加', () => editPhase(s)), button('まとめて追加', () => editPhases(s))),
  ];
}

// ---- 予定と実際 ----
const DEFAULT_LIMIT = { weekday: 120, weekend: 180 };
const limitNow = () => studyLimit || DEFAULT_LIMIT;

function editLimit() {
  const d = { weekday: Study.show(limitNow().weekday), weekend: Study.show(limitNow().weekend) };
  openForm('1日に勉強できる上限', [
    el('div', { className: 'fields' },
      textBox('平日', d.weekday, '例：2時間', v => { d.weekday = v; }), textBox('土日', d.weekend, '例：3時間', v => { d.weekend = v; })),
    el('p', { className: 'hint', textContent: 'すべての資格を合わせた時間です。足りなかった分を振り分けるとき、この時間を超えないようにします。' }),
  ], async () => {
    const [weekday, weekend] = [d.weekday, d.weekend].map(t => (t.trim() ? Study.minutes(t) : 0));
    if (weekday === null || weekend === null) return '時間は、120 や 2時間 のように入れてください';
    await store('readwrite', x => x.put({ id: 'study', weekday, weekend }), 'settings');
  });
}

const addExtra = async (s, from, on) => {
  const now = await store('readonly', x => x.get(s.id), 'studies');
  await saveStudy({ ...now, extras: [...(now.extras || []).filter(x => x.from !== from), { id: crypto.randomUUID(), from, on }] });
  await render();
};

function proposalCard(s, today) {
  const from = Study.shift(Study.monday(today), -7);
  const taken = (s.extras || []).find(x => x.from === from);
  if (taken) {
    const days = Object.entries(taken.on).sort();
    const undo = button(days.length ? '振り分けを取り消す' : '振り分ける案をもう一度見る', async () => {
      const now = await store('readonly', x => x.get(s.id), 'studies');
      await saveStudy({ ...now, extras: now.extras.filter(x => x.id !== taken.id) });
      await render();
      toast(days.length ? '取り消しました' : '案を出しました');
    }, days.length ? 'wide' : 'quiet');
    if (!days.length) return [undo];
    return [el('div', { className: 'card gap' },
      el('p', { className: 'ask', textContent: `前の週の${Study.show(days.reduce((t, [, m]) => t + m, 0))}を、今週に入れてあります` }),
      el('p', { className: 'hint', textContent: days.map(([day, m]) => `${shortDate(day)} ＋${Study.show(m)}`).join('、') }), undo)];
  }
  const p = Study.proposal(s, activeStudies(), limitNow(), today);
  if (!p) return [];
  const skip = button('今回はそのままにする', async () => { await addExtra(s, p.from, {}); toast('そのままにしました'); }, 'quiet');
  const fits = p.short - p.left;
  return [el('div', { className: 'card gap' },
    el('p', { className: 'ask', textContent: fits ? `前の週の残り${Study.show(p.short)}を、今週に振り分ける案です` : `前の週の残りは${Study.show(p.short)}です` }),
    ...(fits ? [el('div', { className: 'shares' }, ...p.days.map(d => el('div', {},
      el('span', { textContent: `${shortDate(d.day)} ＋${Study.show(d.add)}` }),
      el('span', { className: 'meta', textContent: `この日の合計 ${Study.show(d.plan + d.add)}` }))))] : []),
    ...(p.left ? [el('p', { className: 'warn', textContent: fits
      ? `${Study.show(p.left)}は、1日の上限を超えるので今週には入りません。計画の期間や目安の時間を見直すのも手です。`
      : '今週は1日の上限まで予定が入っているので、これ以上は無理な量になります。計画の期間や目安の時間を見直すのも手です。' })] : []),
    ...(fits ? [button(p.left ? `入る分の${Study.show(fits)}だけ振り分ける` : 'この案で振り分ける', async () => {
      await addExtra(s, p.from, Object.fromEntries(p.days.map(d => [d.day, d.add])));
      toast('今週の目安に加えました。取り消すこともできます');
    }, 'main wide')] : []), skip)];
}

function paceNodes(s, today) {
  const list = Study.weeks(s, today);
  if (!list.some(w => w.plan)) return [];
  const week = Study.daysOf(Study.monday(today));
  const [now] = list;
  const due = Study.plannedIn(s, week.filter(d => d < today));
  const doneBefore = Study.time(s, week[0], Study.shift(today, -1));
  const gap = (plan, done) => (done === plan ? '予定どおり' : `予定より${Study.show(Math.abs(done - plan))}${done > plan ? '多い' : '少ない'}`);
  const most = Math.max(...list.flatMap(w => [w.plan, w.done]));
  const rows = list.map((w, n) => el('div', { className: 'item week-row' },
    el('div', { className: 'plain' }, el('span', { textContent: n ? `${shortDate(w.week).split('（')[0]}の週` : '今週' }),
      el('span', { textContent: `${Study.show(w.done)}／${w.plan ? Study.show(w.plan) : '予定なし'}` })),
    el('span', { className: 'track', ariaHidden: 'true' }, at('plan', 0, w.plan / most * 100), ...(w.done ? [at('fill', 0, w.done / most * 100)] : []),
      ...(w.plan ? [at('now', w.plan / most * 100 - 0.4)] : [])),
    el('span', { className: 'meta', textContent: n ? (w.plan ? gap(w.plan, w.done) : '') : [
      due && `昨日までは${gap(due, doneBefore)}`, w.plan && (w.done < w.plan ? `今週の残り${Study.show(w.plan - w.done)}` : '今週の予定に届いています')].filter(Boolean).join('・') })));
  const over = week.filter(d => d >= today && activeStudies().reduce((t, x) => t + Study.planned(x, d), 0) > limitNow()[Study.isRest(d) ? 'weekend' : 'weekday']);
  return [el('h2', { textContent: '予定と実際' }), el('div', { className: 'list' }, ...rows),
    el('p', { className: 'hint', textContent: '濃い棒が実際の時間、薄い棒と縦の線が予定です。' }),
    ...(over.length && s.state === '勉強中' ? [el('p', { className: 'warn', textContent: `${over.map(shortDate).join('、')}は、予定が1日の上限を超えています。計画の目安を減らすか、上限を直してください。` })] : []),
    ...(s.state === '勉強中' ? proposalCard(s, today) : []),
    button(`1日の上限を直す（平日${Study.show(limitNow().weekday)}・土日${Study.show(limitNow().weekend)}）`, editLimit, 'quiet')];
}

// 1回押すだけで、今日の勉強時間を残す。押し間違いは、知らせの出ている間でなくても記録から消せる。
function quickLog(s) {
  return el('div', { className: 'sorts' }, ...[15, 30, 60].map(min => {
    const b = button(`＋${min}分`, async () => {
      const today = Parse.iso(new Date());
      const now = await store('readonly', x => x.get(s.id), 'studies');
      await saveStudy(withEntry(now, 'logs', { id: crypto.randomUUID(), on: today, min, unit: '', count: 0, text: '' }));
      await render();
      toast(`${studyName(s)}に${min}分を記録しました。間違えたときは「勉強の記録」から消せます`);
    });
    b.ariaLabel = `${studyName(s)}に${min}分を記録`;
    return b;
  }));
}

const currentStudy = () => studies.find(s => s.id === studyId) || activeStudies()[0] || studies[0];
const addStudyLog = () => { const s = currentStudy(); return s ? editLog(s) : editStudy(); };

function renderStudy(target) {
  const s = currentStudy();
  if (!s) {
    target.replaceChildren(el('p', { className: 'hint empty', textContent: '資格の勉強の進み具合を見る画面です。下の「資格を追加」から始めます。名前と試験日は、決まっていなくても始められます。' }));
    return;
  }
  studyId = s.id;
  const today = Parse.iso(new Date());
  const days = Study.daysLeft(s, today);
  const total = Study.time(s);
  const nodes = [];
  if (studies.length > 1) {
    nodes.push(select('見る資格', studies.map(x => [x.id, x.state === '勉強中' ? studyName(x) : `${studyName(x)}（${x.state}）`]), s.id, guard(v => { studyId = v; return render(); })));
  }
  nodes.push(el('p', { className: 'figure', textContent: `${studyName(s)} ` }, el('span', { className: 'meta', textContent: s.state === '勉強中' ? '' : s.state })));

  const cell = (name, v) => el('div', {}, el('span', { className: 'meta', textContent: name }), el('strong', { textContent: v }));
  const apply = applyState(s, today);
  nodes.push(el('div', { className: 'sums' },
    cell(s.exam ? `試験日 ${s.exam.replaceAll('-', '/')}${s.sure ? '' : '（見込み）'}` : '試験日', days === null ? '未定' : days > 0 ? `あと${days}日` : days === 0 ? '今日' : '過ぎています'),
    ...(apply ? [cell('申込', apply.text)] : []),
    ...(s.result ? [cell('合格発表', `${s.result.replaceAll('-', '/')}${s.sure ? '' : '（見込み）'}`)] : []),
    cell('今週（月曜から）', Study.show(Study.time(s, Study.monday(today)))),
    cell('これまでの合計', Study.show(total))));

  if (s.hours) {
    const left = Math.max(0, s.hours * 60 - total);
    const pace = days > 0 && Study.pace(left, days);
    const weekly = Study.time(s, Parse.iso(Parse.addDays(new Date(), -27)), today) / 4;
    const daily = Study.time(s, Parse.iso(Parse.addDays(new Date(), -6)), today) / 7;
    nodes.push(el('div', { className: 'card gap' },
      el('p', { className: 'ask', textContent: `目標の${s.hours}時間まで、${left ? `あと${Study.show(left)}` : '届いています'}` }),
      bar(total, s.hours * 60, '勉強時間の進み具合'),
      ...(left && days > 0 ? [el('p', { className: 'hint', textContent: `試験の前日までに、${pace.name}${Study.show(Math.ceil(pace.n))}が必要です。${pace.name === '1日' ? `この7日間は、1日平均${Study.show(Math.round(daily))}` : `直近4週間は、週平均${Study.show(Math.round(weekly))}`}です。` })] : []),
      ...(left && days === null ? [el('p', { className: 'hint', textContent: '試験日を入れると、1日や1週間に必要な時間を計算します。' })] : [])));
  }
  if (apply && apply.alert) {
    nodes.push(el('div', { className: 'card gap' }, el('p', { className: 'ask', textContent: apply.alert }),
      button('申込は済み', async () => { await saveStudy({ ...s, applied: true }); await render(); toast('申込を済みにしました'); }, 'wide')));
  }
  nodes.push(button('名前・日程・目標の時間を直す', () => editStudy(s), 'wide'));

  if (s.state === '勉強中') {
    const g = Study.planned(s, today), d = Study.time(s, today, today);
    nodes.push(...group('今日', [el('div', { className: 'unsorted' }, el('div', { className: 'item plain' },
      el('span', { textContent: Study.phaseOn(s, today).map(p => p.text).join('、') || '勉強した時間' }),
      el('span', { className: 'meta', textContent: g ? `${Study.show(d)}／目安${Study.show(g)}` : Study.show(d) })), quickLog(s))]));
  }
  nodes.push(...paceNodes(s, today), ...phaseNodes(s, today));

  const units = s.units.map(u => {
    const n = Study.reached(s, u);
    const left = u.total - n;
    const pace = days > 0 && left && Study.pace(left, days);
    const node = line({
      title: u.name,
      meta: [u.unit === '%' && u.total === 100 ? `${n}%` : `${n}/${u.total}${u.unit}（${Math.floor(n / u.total * 100)}%）`, pace && `${pace.name}${amount(pace.n)}${u.unit}で間に合う`, !left && '終わり'].filter(Boolean).join('・'),
      open: () => editUnit(s, u),
    });
    node.querySelector('.body').append(bar(n, u.total, `${u.name}の進み具合`));
    return node;
  });
  nodes.push(...group('範囲と教材の進み具合', units, '試験の範囲や教材を入れると、どこまで進んだかと、1日や1週間にやる量の目安が出ます。'),
    el('div', { className: 'row' }, button('1つ追加', () => editUnit(s)), button('まとめて追加', () => editUnits(s))));

  const logs = [...s.logs].reverse().sort((a, b) => b.on.localeCompare(a.on)).map(l => {
    const u = s.units.find(x => x.id === l.unit);
    return line({
      title: [l.min && Study.show(l.min), u && l.count && `${u.name} ${l.count}${u.unit}`].filter(Boolean).join('・'),
      meta: [shortDate(l.on), l.text].filter(Boolean).join('\n'), open: () => editLog(s, l),
    });
  });
  nodes.push(...group('勉強の記録', logs.slice(0, 7), '下の「勉強を記録」のほか、「話して追加」で「30分勉強した」と話しても入ります。'), ...fold('それより前の記録', logs.slice(7)));
  nodes.push(button('ほかの資格を追加', () => editStudy(), 'quiet'));
  target.replaceChildren(...nodes);
}

// 「今日」に、その日にやることと、時間を残すボタンを出す。計画がまだ先の資格は、申込の知らせがあるときだけ出す。
function studyToday(today) {
  const list = activeStudies().map(s => ({
    s, apply: applyState(s, today), phases: Study.phaseOn(s, today), goal: Study.planned(s, today), done: Study.time(s, today, today), days: Study.daysLeft(s, today),
  })).filter(x => x.phases.length || x.goal || x.done || (x.apply && x.apply.alert) || !(x.s.phases || []).length);
  const goal = list.reduce((t, x) => t + x.goal, 0);
  const done = list.reduce((t, x) => t + x.done, 0);
  const nodes = list.map(({ s, apply, phases, goal: g, done: d, days }) => {
    const node = line({
      title: phases.length ? phases.map(p => p.text).join('、') : studyName(s),
      late: Boolean(apply && apply.late),
      meta: [apply && apply.alert, phases.length && studyName(s),
        days === null ? '試験日は未定' : days > 0 ? `試験まであと${days}日${s.sure ? '' : '（見込み）'}` : days === 0 ? '今日が試験日' : '試験日を過ぎています',
        g ? `${Study.show(d)}／目安${Study.show(g)}${Study.extra(s, today) ? `（前の週の分${Study.show(Study.extra(s, today))}を含む）` : ''}` : d ? `今日は${Study.show(d)}` : `今週は${Study.show(Study.time(s, Study.monday(today)))}`].filter(Boolean).join('・'),
      open: guard(() => { ownPart = '勉強'; studyId = s.id; return show('own'); }),
    });
    if (g) node.querySelector('.body').append(bar(d, g, '今日の勉強時間'));
    return el('div', { className: 'unsorted' }, node, quickLog(s));
  });
  // 振り分ける案があるときだけ、勉強の画面への入口を出す。
  const limit = limitNow();
  const waiting = activeStudies().filter(s => Study.proposal(s, activeStudies(), limit, today)?.days.length);
  const links = waiting.map(s => button(`${studyName(s)}：前の週の残りを今週に振り分ける案があります`, () => { ownPart = '勉強'; studyId = s.id; return show('own'); }, 'quiet'));
  return [...group(goal ? `今日の勉強（${Study.show(done)}／目安${Study.show(goal)}）` : '資格の勉強', nodes), ...links];
}

// 話した勉強の記録。資格の名前が合うものを選び、合わなければメモに残す。
function heardStudy(text, today) {
  const active = activeStudies();
  const said = active.length ? Study.spoken(text, today) : null;
  if (!said) return null;
  const plain = t => t.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  const name = plain(said.name);
  const hit = name && active.find(s => s.name && (plain(s.name).includes(name) || name.includes(plain(s.name))));
  return { study: (hit || active.find(s => s.id === studyId) || active[0]).id, on: said.on, min: Study.show(said.min), text: hit ? '' : said.name, title: '' };
}
const heardStudyFields = d => [
  select('資格', activeStudies().map(s => [s.id, studyName(s)]), d.study, v => { d.study = v; }),
  el('div', { className: 'fields' }, textBox('勉強した時間（分）', d.min, '例：30', v => { d.min = v; }), input('日付', 'date', d.on, v => { d.on = v; })),
  textBox('メモ', d.text, '', v => { d.text = v; }),
];
async function saveHeardStudies(list) {
  for (const d of list) {
    const s = await store('readonly', x => x.get(d.study), 'studies');
    await saveStudy(withEntry(s, 'logs', { id: crypto.randomUUID(), on: d.on, min: Study.minutes(d.min), unit: '', count: 0, text: d.text.trim() }));
  }
}
