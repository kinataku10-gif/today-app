'use strict';

// 言葉の辞書。誤変換の置き換え、直した箇所からの学習、よく出る言葉の抽出を行う。
// 登録した言葉は端末の中にだけ保存し、このファイルには書かない。
const Words = (() => {
  // どの人のデータにも出る一般的な言葉は、登録の候補にしない。
  const COMMON = new Set(('本業 法人 個人 長期 案件 仕事 会社 会議 面談 面接 訪問 予約 電話 連絡 確認 相談 報告 説明 準備 作成 提出 送付 '
    + '見積 見積書 請求書 契約書 資料 書類 予定 今日 明日 明後日 昨日 今週 来週 再来週 先週 今月 来月 先月 今年 来年 午前 午後 月曜 火曜 水曜 木曜 金曜 土曜 日曜 '
    + '月曜日 火曜日 水曜日 木曜日 金曜日 土曜日 日曜日 月末 週末 期限 次回 前回 担当 部下 先方 関係者 価格 売上 経費 目標 進捗 問題 内容 対応 検討 '
    + 'メール メモ タスク ミーティング スケジュール').split(' '));

  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // words: [{ word: 正しい言葉, wrongs: [間違われる形] }]
  // 正しい言葉の一部を置き換えないよう、正しい言葉も同時に探して素通しする。
  function apply(text, words) {
    const fix = new Map(words.flatMap(w => w.wrongs.map(x => [x, w.word])));
    if (!fix.size) return { text, marks: [] };
    const keep = words.map(w => w.word);
    const all = [...new Set([...keep, ...fix.keys()])].sort((a, b) => b.length - a.length);
    const marks = [];
    const out = text.replace(new RegExp(all.map(escape).join('|'), 'g'), m => {
      if (keep.includes(m)) return m;
      marks.push({ from: m, to: fix.get(m) });
      return fix.get(m);
    });
    return { text: out, marks };
  }

  const tokens = s => (typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter('ja', { granularity: 'word' }).segment(s), x => x.segment)
    : s.match(/[\p{sc=Han}々]+|[ァ-ヶー]+|[ぁ-ん]+|[A-Za-z0-9]+|./gu) || []);

  // 直す前と後を比べ、言葉の単位で「間違い→正しい」の組を取り出す。
  function learn(before, after) {
    const a = tokens(before);
    const b = tokens(after);
    const len = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
      }
    }
    const pairs = [];
    let from = '';
    let to = '';
    let last = '';
    // 1文字だけの置き換えは関係ない場所まで変えるため、前か後の言葉とつなげて覚える。
    const flush = next => {
      if (from && to) {
        if (from.length < 2) {
          const side = last ? [last, ''] : ['', next || ''];
          from = side[0] + from + side[1];
          to = side[0] + to + side[1];
        }
        if (from.length >= 2 && from.length <= 15 && to.length <= 15) pairs.push({ from, to });
      }
      from = '';
      to = '';
    };
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        flush(a[i]);
        last = a[i];
        i += 1;
        j += 1;
      } else if (j >= b.length || (i < a.length && len[i + 1][j] >= len[i][j + 1])) {
        from += a[i];
        i += 1;
      } else {
        to += b[j];
        j += 1;
      }
    }
    flush('');
    return pairs;
  }

  const runs = s => s.match(/[\p{sc=Han}々ァ-ヶーA-Za-z0-9]{2,}/gu) || [];

  // 3件以上の用件に出てくる言葉。
  function frequent(texts, known) {
    const count = new Map();
    for (const t of texts) {
      for (const w of new Set(runs(t))) {
        if (!COMMON.has(w) && !known.has(w) && !/^\d+/.test(w)) count.set(w, (count.get(w) || 0) + 1);
      }
    }
    return [...count].filter(([, n]) => n >= 3).sort((x, y) => y[1] - x[1]).map(([word, n]) => ({ word, n }));
  }

  // 登録した言葉と1文字だけ違う言葉。自動では直さず、本人に尋ねる。
  function similar(text, words) {
    const known = new Set(words.map(w => w.word));
    const found = [];
    for (const { word } of words) {
      for (const run of runs(text)) {
        for (let i = 0; i + word.length <= run.length; i += 1) {
          const part = run.slice(i, i + word.length);
          const off = [...part].filter((c, k) => c !== word[k]).length;
          if (word.length >= 2 && off === 1 && !known.has(part) && !COMMON.has(part)
            && ![...known].some(k => run.includes(k)) && !found.some(f => f.from === part)) {
            found.push({ from: part, to: word });
          }
        }
      }
    }
    return found.slice(0, 2);
  }

  return { apply, learn, frequent, similar };
})();

if (typeof module !== 'undefined') module.exports = Words;
