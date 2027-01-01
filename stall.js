'use strict';

// 止まっている案件の知らせ。動きの日付は案件の touchedOn に、あとに回した日は snooze に入れる。

const idleLimit = () => stall?.days ?? 14; // 0 なら、動きがないことは知らせない。
const touch = p => ({ ...p, touchedOn: Parse.iso(new Date()), snooze: '' });

// 最後に動いた日。案件を直した日、経緯を書いた日、つながる用件を終えた日のうち、いちばん新しい日。
const lastMove = (p, items) => [
  p.touchedOn || '', Parse.iso(new Date(p.createdAt)), ...p.log.map(m => m.on),
  ...items.filter(i => i.project === p.id && i.done).map(i => i.doneOn || ''),
].sort().pop();

const stepsOf = p => (p.area === '本業' ? Numbers.STEPS : [{ key: 'sales', name: '計上' }]);
const passedSteps = p => stepsOf(p).filter(x => p.steps?.[x.key] && !p.steps[`${x.key}Done`] && p.steps[x.key] < thisMonth());

// 終わった案件、済の案件、あとに回した案件、面談で聞くことに入れた案件は出さない。
function stalled(items, today) {
  return projects.filter(p => !closed(p) && p.chance !== DONE && !(p.snooze && p.snooze > today)
    && !personOf(p.owner)?.topics.some(t => t.project === p.id && !t.doneOn))
    .map(p => {
      const idle = daysSince(lastMove(p, items), today);
      return { p, passed: passedSteps(p), idle: idleLimit() && idle >= idleLimit() ? idle : 0 };
    })
    .filter(x => x.passed.length || x.idle)
    .sort((a, b) => b.passed.length - a.passed.length || b.idle - a.idle);
}

const stallReason = ({ p, passed, idle }) => [
  ...passed.map(x => `${x.name}の予定（${monthText(p.steps[x.key])}）を過ぎています`), idle && `${idle}日動きがありません`,
].filter(Boolean).join('・');

const freshProject = p => store('readonly', s => s.get(p.id), 'projects');
const saveProject = p => store('readwrite', s => s.put(p), 'projects');

function recordMove(p) {
  let text = '';
  openForm(`${p.name}の動き`, [
    textArea('何がありましたか（空のままでもかまいません）', text, v => { text = v; }, 3),
    el('p', { className: 'hint', textContent: '書いた内容は、今日の日付で「これまでの経緯」に残ります。' }),
  ], async () => {
    const now = touch(await freshProject(p));
    await saveProject(text.trim() ? { ...now, log: [...now.log, { id: crypto.randomUUID(), on: Parse.iso(new Date()), text: text.trim() }] } : now);
  });
}

function moveMonths(p, passed) {
  const d = { ...p.steps };
  openForm(`${p.name}の予定を直す`, [
    el('div', { className: 'fields' }, ...passed.flatMap(x => monthFields(x.name, d, x.key))),
    el('p', { className: 'hint', textContent: '済んでいたら、状況を「済み」にします。' }),
  ], async () => {
    const last = lastStep(p.area);
    const end = Boolean(d[`${last}Done`]);
    const steps = end ? finish(d, p.area) : d;
    const all = (p.area === '本業' ? ['first', ...stepsOf(p).map(x => x.key)] : [last]).map(k => steps[k]).filter(Boolean);
    if (passed.some(x => !isMonth(steps[x.key] || ''))) return '時期は、2027-03 のように年と月で入れてください';
    if (all.some((m, n) => n && m < all[n - 1])) return 'あとの段階の予定より遅くなっています。「案件を直す」で、ほかの月も合わせて直してください';
    const now = touch(await freshProject(p));
    await saveProject({ ...now, steps, ...(end ? { chanceBefore: now.chance, chance: DONE } : {}) });
  });
}

const askText = p => `「${p.name}」の今の状況と、次にすること`;
async function askAtTalk(p) {
  const who = await store('readonly', s => s.get(p.owner), 'people');
  await savePerson(withEntry(who, 'topics', { id: crypto.randomUUID(), project: p.id, text: askText(p), doneOn: '' }));
  await render();
  toast(`${who.name}さんの「次の面談で話すこと」に入れました`);
}

function stallRow(x) {
  const { p, passed } = x;
  const who = personOf(p.owner);
  const later = button('1週間後', async () => {
    await saveProject({ ...await freshProject(p), snooze: Parse.iso(Parse.addDays(new Date(), 7)) });
    await render();
    toast('1週間後にもう一度知らせます');
  });
  later.ariaLabel = `${p.name}を1週間後に知らせる`;
  return el('div', { className: 'unsorted' },
    line({ title: p.name, meta: [who ? `${who.name}さん` : p.area, stallReason(x)].join('・'), open: guard(() => openProject(p)) }),
    el('div', { className: 'sorts' },
      passed.length ? button('予定を直す', () => moveMonths(p, passed)) : button('動きあり', () => recordMove(p)),
      ...(who ? [button('面談で聞く', () => askAtTalk(p))] : []), later));
}

// 「今日」には3件まで出し、残りは畳む。
function stallNodes(items, today) {
  const rows = stalled(items, today).map(stallRow);
  return [...group('確かめたい案件', rows.slice(0, 3)), ...fold('ほかの確かめたい案件', rows.slice(3))];
}

// 部下のページで、止まっている案件を「話すこと」の候補に出す。
function askNodes(person, items, today) {
  return stalled(items, today).filter(x => x.p.owner === person.id).map(x => el('div', { className: 'fix' },
    el('span', { textContent: `${x.p.name}：${stallReason(x)}` }), button('話すことに足す', () => askAtTalk(x.p))));
}

function editStall() {
  let days = String(idleLimit());
  openForm('動きがない案件の知らせ', [
    textBox('何日動きがなければ知らせるか', days, '例：14', v => { days = v; }, 'numeric'),
    el('p', { className: 'hint', textContent: '0にすると、日数では知らせません。予定の月を過ぎた案件は、日数に関係なく知らせます。' }),
  ], async () => {
    const n = whole(days);
    if (n === null || n > 365) return '0から365までの数字で入れてください';
    await store('readwrite', s => s.put({ id: 'stall', days: n }), 'settings');
  });
}
$('stall-edit').addEventListener('click', guard(editStall));
