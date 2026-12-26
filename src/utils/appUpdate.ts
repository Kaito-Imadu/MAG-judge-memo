import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { isSplitOpen } from './splitView';

// 新しい版は裏で取得しておき、ホーム画面にいるときだけ切り替える。
// 採点中に切り替えると画面が再読み込みされ、ストップウォッチと書いたばかりの線が消えるため。

const UPDATE_CHECK_MS = 60 * 1000;

let updateReady = false;
let reloadPending = false;   // 切り替え済みで、再読み込みだけが残っている
const listeners = new Set<() => void>();
let activate: ((reloadPage?: boolean) => Promise<void>) | undefined;

const isHome = () => {
  // 2画面表示の間は親の URL がホームのままなので、採点中とみなす
  if (isSplitOpen()) return false;
  const path = window.location.hash.replace(/^#/, '').split('?')[0];
  return path === '' || path === '/';
};

function markReady() {
  updateReady = true;
  listeners.forEach(listener => listener());
}

// 切り替えを頼んだ直後に採点画面へ移っていたら、再読み込みはホームに戻るまで待つ
function reloadAtHome() {
  if (isHome()) {
    window.location.reload();
  } else {
    reloadPending = true;
    markReady();
  }
}

export function startAppUpdates() {
  activate = registerSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // iOS のホーム画面アプリは更新チェックが不安定なため、定期的に確認する
      window.setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => { /* 次の確認で再試行する */ });
      }, UPDATE_CHECK_MS);
    },
    onNeedRefresh: markReady,
    onNeedReload: reloadAtHome,
  });
}

/** 取得済みの新しい版に切り替える。ホーム画面からだけ呼ぶこと */
export function applyAppUpdate() {
  if (reloadPending) {
    window.location.reload();
    return;
  }
  // onNeedReload は、初めて開いた回（登録時に制御元が無いページ）では呼ばれないので自分でも受ける
  navigator.serviceWorker?.addEventListener('controllerchange', reloadAtHome, { once: true });
  void activate?.();
}

export function useAppUpdateReady(): boolean {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => updateReady,
  );
}
