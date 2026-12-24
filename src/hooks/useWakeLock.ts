import { useEffect } from 'react';

// 採点中に画面が自動で消えないようにする。
// アプリを離れると OS が解除するので、戻ってきたときに取り直す。
// 対応していない端末（ホーム画面に追加した iOS 18.3 以前など）や省電力時は、これまでどおり消灯する。
export function useWakeLock() {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let active = true;
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (active) lock = next;
        else await next.release();
      } catch { /* 取得できなくても採点はできる */ }
    };
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);
}
