'use strict';

// 新しい版への切り替えと、拡大縮小の防止。
// 保存データの読み込みに失敗しても更新だけは届くように、ほかのファイルより先に動かす。
const Update = (() => {
  let ready = false; // 新しい版の準備ができ、開き直しを待っている
  let isBusy = () => false;

  // 入力の途中なら開き直さず、知らせだけを出す。
  function apply() {
    if (!ready) return;
    if (isBusy()) document.getElementById('update-note').hidden = false;
    else location.reload();
  }

  async function check() {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    await reg.update();
    return Boolean(reg.installing || reg.waiting || ready);
  }
  const quietly = () => check().catch(() => {}); // 通信できないときは、次の機会に確かめる。

  if ('serviceWorker' in navigator) {
    let controlled = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (controlled) {
        ready = true;
        apply();
      }
      controlled = true;
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(quietly, () => {});
    // ホーム画面のアプリは、閉じずに戻ってくることが多い。戻るたびに新しい版を確かめる。
    document.addEventListener('visibilitychange', () => { if (!document.hidden) quietly(); });
    addEventListener('online', quietly);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('update-go').addEventListener('click', () => location.reload());
  });

  return { check, apply, busyWhen: test => { isBusy = test; } };
})();

// iPhoneは画面の設定だけでは拡大を止められないことがあるので、2本指の操作もここで止める。
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, e => e.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false }); // Macのトラックパッド
