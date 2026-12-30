'use strict';

// 体重の計算と読み取り。画面には触らない。記録は { id: 日付, kg } で、1日1件。
const Weight = (() => {
  const DAY = 864e5;
  const dayNo = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
  const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
  const round = n => Math.round(n * 10) / 10;
  const valid = kg => kg >= 20 && kg <= 300;

  function read(text) {
    const m = String(text).normalize('NFKC').replace(/\s/g, '').match(/^(\d{2,3}(?:\.\d+)?)(?:kg|キロ)?$/i);
    const kg = m ? round(Number(m[1])) : NaN;
    return valid(kg) ? kg : null;
  }

  // 「今朝の体重は72.4キロ」だけを記録とみなす。「体重を65キロにする」のような目標や用件は対象にしない。
  function spoken(text, today) {
    const m = text.normalize('NFKC').replace(/\s/g, '')
      .match(/^(?:(今日|今朝|昨日|きのう|一昨日|おととい)の?)?(?:朝の|夜の)?体重[はが、,:]*(\d{2,3})(?:[.点](\d))?(?:kg|キロ(?:グラム)?)?(?:を記録(?:する)?|だった|でした|です)?$/i);
    if (!m) return null;
    const kg = Number(`${m[2]}.${m[3] || 0}`);
    const back = { 昨日: 1, きのう: 1, 一昨日: 2, おととい: 2 }[m[1]] || 0;
    return valid(kg) ? { id: iso(dayNo(today) - back), kg } : null;
  }

  // ヘルスケアから取り込む項目。体脂肪率は 0.225 と 22.5 のどちらで届いても % にそろえる。
  const ITEMS = [
    { key: 'fat', name: '体脂肪率', label: /体脂肪率|body fat/i, fix: n => round(n <= 1 ? n * 100 : n), ok: n => n >= 2 && n <= 75 },
    { key: 'bmi', name: 'BMI', label: /BMI|ボディマス|body mass index/i, fix: round, ok: n => n >= 10 && n <= 80 },
    { key: 'steps', name: '歩数', label: /歩数|steps?/i, fix: Math.round, ok: n => n >= 1 && n <= 200000 }, // 0 は記録がない日
    { key: 'kg', name: '体重', label: /体重|weight|body mass/i, fix: round, ok: valid },
  ];

  // 日付の書き方はiPhoneの設定で変わる。「2026/12/30」「2026年12月30日」「令和8年12月30日」「Dec 30, 2026」「30 Dec 2026」を読む。
  const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  function day(text) {
    const make = (m, y, month, date) => ({ text: m[0], id: [y, ...[month, date].map(n => String(n).padStart(2, '0'))].join('-') });
    let m = text.match(/(\d{4})[-\/.年]\s?(\d{1,2})[-\/.月]\s?(\d{1,2})日?/);
    if (m) return make(m, m[1], m[2], m[3]);
    m = text.match(/(?:令和|R)\s?(\d{1,2})[-\/.年]\s?(\d{1,2})[-\/.月]\s?(\d{1,2})日?/);
    if (m) return make(m, 2018 + Number(m[1]), m[2], m[3]);
    const name = `(${MONTHS.join('|')})[a-z]*\\.?`;
    m = text.match(new RegExp(`\\b${name}\\s(\\d{1,2}),?\\s(\\d{4})`, 'i'));
    if (m) return make(m, m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]);
    m = text.match(new RegExp(`(\\d{1,2})\\s${name}\\s(\\d{4})`, 'i'));
    return m && make(m, m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]);
  }

  // ヘルスケアから取り出した文字。1行に「項目 日付 値」が入っていれば読む。項目の名前がない行は体重とみなす。
  // 知らない項目や読めない行は飛ばす。同じ項目が同じ日に複数あれば、後の行を使う。
  function parse(text, today) {
    const found = Object.fromEntries(ITEMS.map(i => [i.key, new Map()]));
    for (const raw of text.normalize('NFKC').split(/\r?\n/)) {
      const d = day(raw);
      if (!d || /lb|ポンド/i.test(raw)) continue;
      const { id } = d;
      const at = Date.parse(`${id}T00:00:00Z`);
      if (Number.isNaN(at) || iso(at / DAY) !== id || id > today) continue;
      const rest = raw.replace(d.text, ' ')
        .replace(/\d{1,2}[:時]\d{1,2}(?:[:分]\d{1,2})?/g, ' ').replace(/(\d),(?=\d{3})/g, '$1');
      const named = ITEMS.find(i => i.label.test(rest));
      if (!named && /[^\s\d.,;:|/a-z%()キロ午前後-]/i.test(rest)) continue;
      const item = named || ITEMS.find(i => i.key === 'kg');
      const value = (rest.match(/\d+(?:\.\d+)?/g) || []).map(n => item.fix(Number(n))).filter(item.ok).pop(); // 値は行の最後にある。
      // 「過去30日」の歩数は、30日前の日だけ途中の時刻からの合計になるので使わない。
      if (item.key === 'steps' && id === iso(dayNo(today) - 30)) continue;
      if (value !== undefined) found[item.key].set(id, value);
    }
    return Object.fromEntries(Object.entries(found).map(([key, days]) => [key,
      [...days].map(([id, value]) => ({ id, value })).sort((p, q) => p.id.localeCompare(q.id))]));
  }

  // 直近28日の記録に直線を当てて、1週間あたりの増減と今の水準を出す。日ごとの上下に振られないようにするため。
  function trend(list, today) {
    const now = dayNo(today);
    const near = list.map(w => ({ x: dayNo(w.id) - now, y: w.kg })).filter(p => p.x > -28 && p.x <= 0);
    if (near.length < 4 || near[near.length - 1].x - near[0].x < 13) return null;
    const mx = near.reduce((t, p) => t + p.x, 0) / near.length;
    const my = near.reduce((t, p) => t + p.y, 0) / near.length;
    const slope = near.reduce((t, p) => t + (p.x - mx) * (p.y - my), 0) / near.reduce((t, p) => t + (p.x - mx) ** 2, 0);
    return { week: slope * 7, level: my - slope * mx };
  }

  // list は日付の古い順。
  function progress(goal, list, today) {
    const kg = list[list.length - 1].kg;
    const down = goal.target < goal.start;
    const left = round(down ? kg - goal.target : goal.target - kg);
    const days = dayNo(goal.to) - dayNo(today);
    const span = Math.abs(goal.start - goal.target);
    const t = trend(list, today);
    const end = t && days > 0 ? round(t.level + t.week * days / 7) : null;
    return {
      kg, down, left, days,
      rate: Math.max(0, Math.min(100, Math.floor((span - left) / span * 100 + 1e-9))),
      state: left <= 0 ? 'reached' : days <= 0 ? 'after' : 'during',
      need: left > 0 && days > 0 ? left / days * 7 : 0,
      week: t && t.week,
      end,
      enough: end !== null && (down ? end <= goal.target : end >= goal.target),
    };
  }

  return { ITEMS, read, spoken, parse, trend, progress, dayNo };
})();

if (typeof module !== 'undefined') module.exports = Weight;
