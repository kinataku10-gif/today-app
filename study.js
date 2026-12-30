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
  return { minutes, show, monday, time, reached, daysLeft, pace, spoken };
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
  const d = s ? { ...s } : { id: crypto.randomUUID(), name: '', exam: '', sure: true, applyFrom: '', applyTo: '', applied: false, result: '', hours: 0, state: '勉強中', units: [], logs: [] };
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

// 勉強中の資格を「今日」に1行で出す。
function studyToday(today) {
  return activeStudies().map(s => {
    const days = Study.daysLeft(s, today);
    const done = Study.time(s, today, today);
    const apply = applyState(s, today);
    return line({
      late: Boolean(apply && apply.late),
      title: studyName(s),
      meta: [apply && apply.alert, days === null ? '試験日は未定' : days > 0 ? `試験まであと${days}日${s.sure ? '' : '（見込み）'}` : days === 0 ? '今日が試験日' : '試験日を過ぎています',
        done ? `今日は${Study.show(done)}` : `今週は${Study.show(Study.time(s, Study.monday(today)))}`,
        // 今日の分を足しても目安が動かないように、今日の記録を除いた残りから出す。
        s.hours && days > 0 && s.hours * 60 > Study.time(s) - done && `1日の目安 ${Study.show(Math.ceil((s.hours * 60 - Study.time(s) + done) / days))}`].filter(Boolean).join('・'),
      open: guard(() => { ownPart = '勉強'; studyId = s.id; return show('own'); }),
    });
  });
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
