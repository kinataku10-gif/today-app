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

  // ヘルスケアから取り出した文字。1行に日付と体重が1つずつ入っていれば読む。同じ日は後の行を使う。
  function parse(text, today) {
    const days = new Map();
    for (const raw of text.normalize('NFKC').split(/\r?\n/)) {
      const d = raw.match(/(\d{4})[-\/.年]\s?(\d{1,2})[-\/.月]\s?(\d{1,2})日?/);
      if (!d || /lb|ポンド/i.test(raw)) continue;
      const id = [d[1], d[2].padStart(2, '0'), d[3].padStart(2, '0')].join('-');
      const at = Date.parse(`${id}T00:00:00Z`);
      if (Number.isNaN(at) || iso(at / DAY) !== id || id > today) continue;
      const rest = raw.replace(d[0], ' ').replace(/\d{1,2}[:時]\d{1,2}(?:[:分]\d{1,2})?/g, ' ');
      const kg = (rest.match(/\d+(?:\.\d+)?/g) || []).map(n => round(Number(n))).find(valid);
      if (kg) days.set(id, kg);
    }
    return [...days].map(([id, kg]) => ({ id, kg })).sort((a, b) => a.id.localeCompare(b.id));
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

  return { read, spoken, parse, trend, progress, dayNo };
})();

if (typeof module !== 'undefined') module.exports = Weight;
