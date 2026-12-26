import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { isSplitOpen } from './splitView';

// 新しい版は裏で取得しておき、ホーム画面にいるときだけ切り替える。
// 採点中に切り替えると画面が再読み込みされ、ストップウォッチと書いたばかりの線が消えるため。

const UPDATE_CHECK_MS = 60 * 1000;

// 最新かどうか。Service Worker が使えない環境では unknown のまま
export type UpdateStatus = 'unknown' | 'checking' | 'latest' | 'updating' | 'offline' | 'failed';
interface UpdateCheck { status: UpdateStatus; checkedAt?: Date }

let updateReady = false;
let check: UpdateCheck = { status: 'unknown' };
let registration: ServiceWorkerRegistration | undefined;
let reloadPending = false;   // 切り替え済みで、再読み込みだけが残っている
const listeners = new Set<() => void>();
let activate: ((reloadPage?: boolean) => Promise<void>) | undefined;

const isHome = () => {
  // 2画面表示の間は親の URL がホームのままなので、採点中とみなす
  if (isSplitOpen()) return false;
  const path = window.location.hash.replace(/^#/, '').split('?')[0];
  return path === '' || path === '/';
};

const notify = () => listeners.forEach(listener => listener());

function setStatus(status: UpdateStatus) {
  check = { status, checkedAt: new Date() };
  notify();
}

function markReady() {
  updateReady = true;
  setStatus('updating');
}

/** 新しい版があるか確認する。定期的な確認では「確認中」を出さない */
export async function checkForUpdate(showProgress = false) {
  if (!registration || updateReady) return;
  if (!navigator.onLine) {
    setStatus('offline');
    return;
  }
  if (showProgress) setStatus('checking');
  try {
    await registration.update();
    if (updateReady) return;
    // active が無いのは初めて開いた回で、読み込み中の版がそのまま最新になる
    setStatus(registration.active && (registration.installing || registration.waiting) ? 'updating' : 'latest');
  } catch {
    setStatus(navigator.onLine ? 'failed' : 'offline');
  }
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
    onRegisteredSW(_swUrl, registered) {
      if (!registered) return;
      registration = registered;
      // iOS のホーム画面アプリは更新チェックが不安定なため、定期的に確認する
      const recheck = () => { void checkForUpdate(); };
      recheck();
      window.setInterval(recheck, UPDATE_CHECK_MS);
      window.addEventListener('online', recheck);
      window.addEventListener('offline', recheck);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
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

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useAppUpdateReady = () => useSyncExternalStore(subscribe, () => updateReady);
export const useUpdateCheck = () => useSyncExternalStore(subscribe, () => check);
