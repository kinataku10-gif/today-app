'use strict';

// 金額や目標の計算だけを置く。画面には触らない。
const Numbers = (() => {
  const DAY = 864e5;
  const dayNo = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
  const add = (a, b) => Math.round((a + b) * 100) / 100;
  const sum = list => list.reduce(add, 0);

  // 「1,200,000」「１２０万」「1億2000万」「-5」を数にする。読めなければ null。
  function read(text) {
    const s = String(text).normalize('NFKC').replace(/[,、\s]/g, '').replace(/[円¥]/g, '').replace(/^[−‐ー]/, '-');
    const m = s.match(/^(-?)(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(\d+(?:\.\d+)?)?$/);
    if (!m || !(m[2] || m[3] || m[4])) return null;
    const n = Number(m[2] || 0) * 1e8 + Number(m[3] || 0) * 1e4 + Number(m[4] || 0);
    return Math.round((m[1] ? -n : n) * 100) / 100;
  }

  const show = (n, unit = '') => `${n.toLocaleString('ja-JP', { maximumFractionDigits: 2 })}${unit}`;

  function total(money, from, to) {
    const inside = money.filter(m => m.on >= from && m.on <= to);
    const of = type => sum(inside.filter(m => m.type === type).map(m => m.amount));
    const sales = of('売上');
    const cost = of('経費');
    return { sales, cost, profit: add(sales, -cost) };
  }

  // 新しい月から並べる。
  function months(money) {
    return [...new Set(money.map(m => m.on.slice(0, 7)))].sort().reverse()
      .map(month => ({ month, ...total(money, `${month}-01`, `${month}-31`) }));
  }

  // 本業の案件の段階。時期は月までで持つ。
  const STEPS = [
    { key: 'contract', name: '契約', short: '契約' },
    { key: 'exclusive', name: '独占交渉', short: '独占交渉' },
    { key: 'closing', name: 'クロージング', short: 'クロージング' },
  ];

  // 案件の手数料。本業は売り側と買い側で別にもらい、買い側の合計は中間報酬と残りに分かれる。
  // 中間報酬は独占交渉、そのほかはクロージングの月に計上する。法人の案件は売上だけを持つ。
  function fees(p) {
    const f = { sell: 0, buy: 0, middle: 0, sales: 0, ...p.fees };
    const s = p.steps || {};
    const part = (name, amount, key, buy = false) => ({ name, amount, key, done: Boolean(s[`${key}Done`]), on: s[key] || '', buy });
    const parts = (p.area === '本業'
      ? [part('売り側', f.sell, 'closing'), part('中間報酬', f.middle, 'exclusive', true), part('クロージング時', add(f.buy, -f.middle), 'closing', true)]
      : [part('売上', f.sales, 'sales')]).filter(x => x.amount > 0)
      // クロージングまで済んだら、独占交渉に印がなくても中間報酬は計上済みにする。
      .map(x => (x.key === 'exclusive' && !x.done && s.closingDone ? { ...x, done: true, on: x.on || s.closing } : x));
    const all = sum(parts.map(x => x.amount));
    const done = sum(parts.filter(x => x.done).map(x => x.amount));
    return { parts, total: all, done, rate: all ? Math.floor(done / all * 100) : 0 };
  }

  // source は、add（入れた数字を足す）、latest（最後に入れた数字を使う）、sales・profit（売上と経費の記録から）、fees（計上済みの手数料から）。
  function current(goal, money) {
    if (goal.source === 'sales' || goal.source === 'profit') return total(money, goal.from, goal.to)[goal.source];
    if (goal.source === 'fees') return total(money, goal.from, goal.to).sales;
    const logs = goal.logs || [];
    if (goal.source === 'add') return sum(logs.map(l => l.value));
    return logs.reduce((best, l) => (!best || l.on >= best.on ? l : best), null)?.value ?? 0;
  }

  // 目安は、期間の中で毎日同じだけ進むと考えた場合の数字。
  function progress(goal, money, today) {
    const value = current(goal, money);
    const days = dayNo(goal.to) - dayNo(goal.from) + 1;
    const passed = Math.min(days, Math.max(0, dayNo(today) - dayNo(goal.from) + 1));
    const left = add(goal.target, -value);
    const restDays = days - passed + (passed ? 1 : 0);
    return {
      value,
      rate: Math.floor(value / goal.target * 100),
      left,
      state: left <= 0 ? 'reached' : today < goal.from ? 'before' : today > goal.to ? 'after' : 'during',
      pace: Math.round(goal.target * passed / days),
      monthly: restDays > 31 ? Math.ceil(left / (restDays / (365 / 12))) : null,
      restDays,
    };
  }

  // ---- 法人の期 ----
  const iso = ms => new Date(ms).toISOString().slice(0, 10);

  // 決算月（1〜12）から、その日を含む期の初日と末日を出す。設立した期は、設立日から始める。
  function term(endMonth, date, founded = '') {
    const [y, m] = date.split('-').map(Number);
    const year = m > endMonth ? y + 1 : y;
    const start = iso(Date.UTC(year - 1, endMonth, 1));
    const to = iso(Date.UTC(year, endMonth, 0));
    return { from: founded > start && founded <= to ? founded : start, to };
  }

  // 損益の表。months は期の各月、costs は科目ごとの経費（多い順）。
  function statement(money, { from, to }) {
    const inside = money.filter(m => m.on >= from && m.on <= to);
    const months = [];
    for (let [y, m] = from.split('-').map(Number); ; m += 1) {
      const month = iso(Date.UTC(y, m - 1, 1)).slice(0, 7);
      if (month > to.slice(0, 7)) break;
      months.push(month);
    }
    const line = list => ({
      total: sum(list.map(m => m.amount)),
      by: months.map(month => sum(list.filter(m => m.on.startsWith(month)).map(m => m.amount))),
    });
    const costs = inside.filter(m => m.type === '経費');
    const names = [...new Set(costs.map(m => m.category || '科目なし'))];
    const sales = line(inside.filter(m => m.type === '売上'));
    const cost = line(costs);
    return {
      months,
      sales,
      costs: names.map(name => ({ name, ...line(costs.filter(m => (m.category || '科目なし') === name)) })).sort((a, b) => b.total - a.total),
      cost,
      profit: { total: add(sales.total, -cost.total), by: months.map((_, n) => add(sales.by[n], -cost.by[n])) },
    };
  }

  // 期末の見込み。記録を始めた月から先月までの平均が、今月以降も続くと考える。
  // 今月以降で、もう平均より多く記録している月は、その数字を使う。
  function landing(table, today) {
    const now = today.slice(0, 7);
    const first = table.months.findIndex((_, n) => table.sales.by[n] || table.cost.by[n]);
    const next = table.months.findIndex(m => m >= now);
    if (next === -1 || first === -1 || next <= first) return null;
    const guess = by => {
      const mean = sum(by.slice(first, next)) / (next - first);
      return Math.round(sum(by.slice(0, next)) + by.slice(next).reduce((t, v) => t + Math.max(v, mean), 0));
    };
    const sales = guess(table.sales.by);
    const cost = guess(table.cost.by);
    return { sales, cost, profit: sales - cost, count: next - first };
  }

  return { read, show, total, STEPS, fees, months, current, progress, term, statement, landing };
})();

if (typeof module !== 'undefined') module.exports = Numbers;
