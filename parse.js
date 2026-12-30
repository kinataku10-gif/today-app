'use strict';

// 取り込む文字は2通り。話したままの文と、ショートカットの結果（1行1件「種類|区分|内容|期限」）。
// 日付の計算は、どちらもここで行う。
const Parse = (() => {
  const KINDS = ['タスク', '予定', '長期', 'メモ'];
  const AREAS = ['本業', '法人', '個人'];
  const WEEK = '日月火水木金土';
  const DIGIT = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

  const iso = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map(n => String(n).padStart(2, '0')).join('-');

  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

  // 日・月・時などの前にある漢数字だけを算用数字にする（「日曜」「月曜」は対象外）。
  const toDigits = s => s.replace(/([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])(?=[日月時分週]|か月|ヶ月)/g, m => {
    const at = m.indexOf('十');
    if (at < 0) return DIGIT[m];
    return (at ? DIGIT[m[0]] : 1) * 10 + (DIGIT[m[at + 1]] || 0);
  });

  const clean = s => toDigits(s.normalize('NFKC').replace(/\s+/g, ''));

  // 実在しない日付（2月30日など）は null にする。
  const exact = (y, m, d) => {
    const x = new Date(y, m - 1, d);
    return x.getMonth() === m - 1 && x.getDate() === d ? x : null;
  };

  // 読み取れない言い方は '' を返し、確認画面で本人が選ぶ。
  function date(phrase, now = new Date()) {
    const s = clean(phrase);
    const today = addDays(now, 0);
    let m;
    const out = d => (d ? iso(d) : '');

    if ((m = s.match(/(\d{4})[-\/年](\d{1,2})[-\/月](\d{1,2})/))) return out(exact(+m[1], +m[2], +m[3]));
    if ((m = s.match(/(\d{1,2})(?:月|\/)(\d{1,2})/))) {
      const d = exact(today.getFullYear(), +m[1], +m[2]);
      return out(d && d < today ? exact(today.getFullYear() + 1, +m[1], +m[2]) : d);
    }
    if ((m = s.match(/(\d+)日後/))) return out(addDays(today, +m[1]));
    if ((m = s.match(/(\d+)週間後/))) return out(addDays(today, 7 * m[1]));
    if (/明後日|あさって/.test(s)) return out(addDays(today, 2));
    if (/明日|あした/.test(s)) return out(addDays(today, 1));
    if (/今日|本日|今夜|今晩/.test(s)) return out(today);
    if (/来月末|来月の?月末/.test(s)) return out(new Date(today.getFullYear(), today.getMonth() + 2, 0));
    if (/今月末|今月中|月末/.test(s)) return out(new Date(today.getFullYear(), today.getMonth() + 1, 0));
    if ((m = s.match(/(再来週|来週|今週)?の?([日月火水木金土])曜/))) {
      const target = WEEK.indexOf(m[2]);
      if (!m[1]) return out(addDays(today, (target - today.getDay() + 7) % 7));
      const monday = addDays(today, -((today.getDay() + 6) % 7));
      const weeks = { 今週: 0, 来週: 1, 再来週: 2 }[m[1]];
      return out(addDays(monday, weeks * 7 + (target + 6) % 7));
    }
    if ((m = s.match(/(来月)?の?(\d{1,2})日/))) {
      const base = today.getMonth() + 1 + (m[1] ? 1 : 0);
      const at = month => {
        const first = new Date(today.getFullYear(), month - 1, 1);
        return exact(first.getFullYear(), first.getMonth() + 1, +m[2]);
      };
      const d = at(base);
      return out(!m[1] && d && d < today ? at(base + 1) : d);
    }
    return '';
  }

  function time(phrase) {
    const s = clean(phrase);
    const m = s.match(/(午前|午後)?(\d{1,2})(?::(\d{2})|時(半|(\d{1,2})分)?)(?!間)/);
    if (!m) return '';
    let h = +m[2];
    if (m[1] === '午後' && h < 12) h += 12;
    const min = m[3] ? +m[3] : m[4] === '半' ? 30 : +(m[5] || 0);
    return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : '';
  }

  // 話した文に出てくる日時の言い方。
  const DAY = [
    '(?:(?:再来週|来週|今週)の?)?[月火水木金土日]曜日?', '再来週|来週中?|今週中?',
    '\\d{1,2}月\\d{1,2}日', '来月の?(?:\\d{1,2}日|末|月末)', '今月末|今月中|月末',
    '\\d+日後|\\d+週間後', '明後日|あさって|明日|あした|今日中?|本日中?|今夜|今晩', '\\d{1,2}日(?!間)',
  ].join('|');
  const CLOCK = '(?:午前|午後)?\\d{1,2}時(?!間)(?:半|\\d{1,2}分)?';
  const WHEN = new RegExp(`(?:(?:${DAY})(?:の?(?:${CLOCK}))?|${CLOCK})(?:までに|まで|には|に|から|は)?[、,]?`);
  const AREA = { 本業: /本業/, 法人: /法人/, 個人: /個人|プライベート/ };

  // 話した1文から、種類・区分・日時を決まった規則で読み取る。
  function sentence(raw, now) {
    let title = toDigits(raw.normalize('NFKC')).trim();
    const said = (title.match(WHEN) || [''])[0].replace(/[、,]$/, '');
    if (said) title = title.replace(WHEN, '');
    const area = AREAS.find(a => AREA[a].test(title)) || '';
    title = title
      .replace(/^(?:それと|それから|あと|えっと|えーと|で|次に)[、,\s]*/, '')
      .replace(/^(?:本業|法人|個人|プライベート)(?:の|で|は)?[、,\s]*/, '')
      .replace(/^(?:メモ|長期(?:の仕事)?(?:で|の|は)?)[、,:\s]*/, '')
      .replace(/^[、,\s]+|[、,\s]+$/g, '') || raw.trim();
    const at = said ? time(said) : '';
    const due = said ? date(said, now) : '';
    const meeting = /打ち?合わ?せ|会議|面談|面接|予約|訪問|来客|会食|ミーティング/.test(title);
    const action = /(?:[うくぐすつぬぶむる]|こと|たい|ください|確認|連絡|提出|作成|電話|送付|準備)$/.test(title);
    const long = /^\s*(?:(?:本業|法人|個人|プライベート)の?)?長期/.test(raw);
    const kind = /^\s*メモ/.test(raw) ? 'メモ' : long ? '長期' : meeting && said ? '予定' : action || said ? 'タスク' : 'メモ';
    return { kind, area, title, due, time: at, said, unsure: Boolean(said && !due) };
  }

  function row(raw, now) {
    const cells = raw.replace(/^[|｜]|[|｜]$/g, '').split(/[|｜]/).map(c => c.trim());
    if (cells.length < 3) return { kind: 'メモ', area: '', title: raw, due: '', time: '', said: '', unsure: true };
    const [kind, area, title] = cells;
    const said = /^(なし|無し|不明|-)?$/.test(cells[3] || '') ? '' : cells[3];
    const due = said ? date(said, now) : '';
    return {
      kind: KINDS.includes(kind) ? kind : 'メモ',
      area: AREAS.includes(area) ? area : '',
      title,
      due,
      time: said ? time(said) : '',
      said,
      unsure: !KINDS.includes(kind) || !title || Boolean(said && !due),
    };
  }

  // 形が崩れた行も捨てず、確認画面に出す。
  const split = text => text.split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*・]|\d+[.)])\s*/, '').trim())
    .filter(l => l && !/^```/.test(l) && !/^\|?\s*種類\s*[|｜]/.test(l) && !/^[|｜\s:-]+$/.test(l))
    .flatMap(l => (/[|｜]/.test(l) ? [l] : l.split(/[。！？!?]+/).filter(x => x.trim())));

  const one = (raw, now = new Date()) => (/[|｜]/.test(raw) ? row(raw, now) : sentence(raw, now));

  const lines = (text, now = new Date()) => split(text).map(l => one(l, now));

  return { KINDS, AREAS, clean, iso, addDays, date, time, split, one, lines };
})();

if (typeof module !== 'undefined') module.exports = Parse;
