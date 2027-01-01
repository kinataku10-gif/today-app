'use strict';

// 仕事の画面のうち、部下の部分。1人1ページで、面談の前に見る順に並べる。

let personId = '';
const personOf = id => people.find(p => p.id === id);
const savePerson = p => store('readwrite', s => s.put(p), 'people');

function editPerson(p) {
  const d = { ...p };
  openForm(p.createdAt ? '部下の情報を直す' : '部下を追加', [
    input('名前', 'text', d.name, v => { d.name = v; }),
    input('役割や担当（なくてもかまいません）', 'text', d.role, v => { d.role = v; }),
    input('次の面談の日', 'date', d.next, v => { d.next = v; }),
    ...(projects.some(x => x.owner === p.id) ? [el('p', { className: 'hint', textContent: 'この人を消すと、この人の案件は「自分の案件」に移ります。手数料の目標は消えます。' })] : []),
  ], async () => {
    d.name = d.name.trim();
    if (!d.name) return '名前を入れてください';
    await savePerson({ createdAt: Date.now(), ...d });
  }, p.createdAt && (async () => {
    const held = projects.filter(x => x.owner === p.id);
    await store('readwrite', s => { for (const x of held) s.put({ ...x, owner: '' }); }, 'projects');
    const goals = (await allOf('goals')).filter(g => g.owner === p.id);
    await store('readwrite', s => { for (const g of goals) s.delete(g.id); }, 'goals');
    await store('readwrite', s => s.delete(p.id), 'people');
    await show('work');
  }));
}

const newPerson = () => editPerson({ id: crypto.randomUUID(), name: '', role: '', next: '', topics: [], goals: [], talks: [], notes: [] });

function openPerson(p) {
  if (personId !== p.id) $('topic').value = $('talk').value = '';
  personId = p.id;
  return show('person');
}

const lastTalk = p => p.talks.reduce((last, t) => (t.on > last ? t.on : last), '');
const openTopics = p => p.topics.filter(t => !t.doneOn);
const daysSince = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

function personRow(p) {
  const today = Parse.iso(new Date());
  const last = lastTalk(p);
  const late = Boolean(p.next && p.next < today);
  const held = projects.filter(x => x.owner === p.id && !closed(x)).length;
  return line({
    title: p.name,
    late,
    meta: [
      p.next ? `次の面談 ${shortDate(p.next)}${late ? '（過ぎています）' : ''}` : '次の面談は未定',
      last && `前回から${daysSince(last, today)}日`,
      held && `案件${held}件`,
      openTopics(p).length && `話すこと${openTopics(p).length}件`,
    ].filter(Boolean).join('・'),
    open: guard(() => openPerson(p)),
  });
}

function renderPeople(target) {
  target.replaceChildren(...(projects.some(ownerOf) ? [button('部下全員の案件管理表を見る', () => openLedger('*'), 'main wide')] : []), ...group('部下', people.map(personRow), 'まだいません。下の「部下を追加」から入れてください。'));
}

// 今日までに面談の予定がある人を「今日」に出す。
const talksToday = today => people.filter(p => p.next && p.next <= today).map(p => line({
  title: `${p.name}さんと面談`,
  late: p.next < today,
  meta: [p.next < today && `${shortDate(p.next)}の予定`, `話すこと${openTopics(p).length}件`].filter(Boolean).join('・'),
  open: guard(() => openPerson(p)),
}));

// リストの1件を足す・直す・消す。
const withEntry = (p, key, entry) => ({
  ...p, [key]: p[key].some(x => x.id === entry.id) ? p[key].map(x => (x.id === entry.id ? entry : x)) : [...p[key], entry],
});
const without = (p, key, id) => ({ ...p, [key]: p[key].filter(x => x.id !== id) });

function editTopic(p, t) {
  const d = { ...t };
  openForm('話すことを直す', [textArea('話すこと', d.text, v => { d.text = v; }, 3)], async () => {
    if (!d.text.trim()) return '話すことを入れてください';
    await savePerson(withEntry(p, 'topics', { ...d, text: d.text.trim() }));
  }, () => savePerson(without(p, 'topics', t.id)));
}

function editTalk(p, t) {
  const d = { ...t };
  openForm('面談メモを直す', [
    input('日付', 'date', d.on, v => { d.on = v; }),
    textArea('メモ', d.text, v => { d.text = v; }, 6),
  ], async () => {
    if (!d.on || !d.text.trim()) return '日付とメモを入れてください';
    await savePerson(withEntry(p, 'talks', { ...d, text: d.text.trim() }));
  }, () => savePerson(without(p, 'talks', t.id)));
}

function editPersonGoal(p, g) {
  const d = { text: '', due: '', rate: 0, ...g };
  openForm(g ? '目標を直す' : '目標を追加', [
    textArea('目標', d.text, v => { d.text = v; }, 3),
    el('div', { className: 'fields' },
      input('期限', 'date', d.due, v => { d.due = v; }),
      select('進み具合', RATES, String(d.rate), v => { d.rate = Number(v); })),
  ], async () => {
    if (!d.text.trim()) return '目標を入れてください';
    await savePerson(withEntry(p, 'goals', { id: crypto.randomUUID(), ...d, text: d.text.trim() }));
  }, g && (() => savePerson(without(p, 'goals', g.id))));
}

// 性格の決めつけにならないように、起きたこと・接し方・結果を分けて書く。
function editNote(p, n) {
  const d = { on: Parse.iso(new Date()), what: '', how: '', result: '', ...n };
  openForm(n ? '接し方のメモを直す' : '接し方のメモを追加', [
    input('日付', 'date', d.on, v => { d.on = v; }),
    textArea('何があったか', d.what, v => { d.what = v; }, 2),
    textArea('どう接したか', d.how, v => { d.how = v; }, 2),
    textArea('どうなったか', d.result, v => { d.result = v; }, 2),
  ], async () => {
    if (!d.on || !d.what.trim()) return '日付と、何があったかを入れてください';
    await savePerson(withEntry(p, 'notes', { id: crypto.randomUUID(), ...d }));
  }, n && (() => savePerson(without(p, 'notes', n.id))));
}

const newest = list => [...list].sort((a, b) => b.on.localeCompare(a.on));
const fold = (name, nodes) => (nodes.length ? [el('details', {}, el('summary', { textContent: `${name}（${nodes.length}件）` }), el('div', { className: 'list' }, ...nodes))] : []);

function renderPerson(items) {
  const p = personOf(personId);
  if (!p) return show('work');
  const today = Parse.iso(new Date());
  const last = lastTalk(p);
  const late = Boolean(p.next && p.next < today);
  $('person-name').textContent = p.name;
  $('person-role').textContent = p.role;
  $('person-next').textContent = [
    p.next ? `次の面談は${shortDate(p.next)}${late ? '（過ぎています）' : ''}` : '次の面談は決まっていません',
    last ? `前回は${shortDate(last)}で、${daysSince(last, today)}日たっています` : '面談メモはまだありません',
  ].join('。');

  const topicRow = t => line({
    title: t.text, done: Boolean(t.doneOn), meta: t.doneOn ? `${shortDate(t.doneOn)}に話した` : '',
    check: async on => { await savePerson(withEntry(p, 'topics', { ...t, doneOn: on ? today : '' })); await render(); },
    open: () => editTopic(p, t),
  });
  const topics = openTopics(p).map(topicRow);
  $('topic-list').replaceChildren(
    ...(topics.length ? [el('div', { className: 'list' }, ...topics)] : []),
    ...fold('話したこと', p.topics.filter(t => t.doneOn).sort((a, b) => b.doneOn.localeCompare(a.doneOn)).map(topicRow)));

  $('topic-ask').replaceChildren(...askNodes(p, items, today));
  const held = projects.filter(x => x.owner === p.id && !closed(x));
  const ended = projects.filter(x => x.owner === p.id && closed(x));
  $('person-projects').replaceChildren(
    ...group('案件', held.map(x => projectRow(x)), 'まだありません。この人の案件は、ここから入れます。'),
    ...fold('終わった案件', ended.map(x => projectRow(x))),
    el('div', { className: 'row' }, button('案件を追加', () => newProject(p.id)), ...(held.length + ended.length ? [button('案件管理表', () => openLedger(p.id))] : [])));
  const goals = p.goals.map(g => {
    const node = line({ title: g.text, meta: [`${g.rate}%`, g.due && `期限 ${shortDate(g.due)}`].filter(Boolean).join('・'), late: Boolean(g.due && g.due < today && g.rate < 100), open: () => editPersonGoal(p, g) });
    node.querySelector('.body').append(bar(g.rate, 100, '目標の進み具合'));
    return node;
  });
  const talks = newest(p.talks).map(t => line({ title: t.text, meta: shortDate(t.on), open: () => editTalk(p, t) }));
  $('talk-list').replaceChildren(
    ...(talks.length ? [el('div', { className: 'list' }, talks[0])] : []),
    ...fold('それより前の面談', talks.slice(1)));
  const notes = newest(p.notes).map(n => line({
    title: n.what,
    meta: [n.how && `接し方：${n.how}`, n.result && `結果：${n.result}`, shortDate(n.on)].filter(Boolean).join('\n'),
    open: () => editNote(p, n),
  }));
  $('person-more').replaceChildren(
    ...group('目標', goals, 'まだありません。'),
    button('目標を追加', () => editPersonGoal(p), 'wide'),
    ...group('接し方のメモ', notes, '「こういう人だ」という決めつけではなく、あったことと、うまくいった接し方を書きます。本人に見られても説明できる内容にとどめてください。'),
    button('接し方のメモを追加', () => editNote(p), 'wide'));
}

$('person-edit').addEventListener('click', () => editPerson(personOf(personId)));
$('topic-add').addEventListener('click', guard(async () => {
  const text = $('topic').value.trim();
  if (!text) return toast('話すことを入れてください');
  await savePerson(withEntry(personOf(personId), 'topics', { id: crypto.randomUUID(), text, doneOn: '' }));
  $('topic').value = '';
  await render();
}));
$('talk-add').addEventListener('click', guard(async () => {
  const text = $('talk').value.trim();
  if (!text) return toast('メモを入れてください');
  const today = Parse.iso(new Date());
  const p = withEntry(personOf(personId), 'talks', { id: crypto.randomUUID(), on: today, text });
  const met = Boolean(p.next && p.next <= today); // 予定していた面談が済んだら、次の日を決め直してもらう。
  await savePerson(met ? { ...p, next: '' } : p);
  $('talk').value = '';
  await render();
  toast(met ? 'メモを残しました。次の面談の日を決めてください' : 'メモを残しました');
}));
