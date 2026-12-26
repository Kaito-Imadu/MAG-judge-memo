import { useSyncExternalStore } from 'react';

// 2画面表示。ホーム画面に追加した iPad のアプリは自分の窓を2つ持てないので、
// 1つのアプリの中に同じアプリを iframe で2つ並べる（IndexedDB は共有される）。
// 親: components/SplitView.tsx、子（ペイン）: ?pane=番号 を付けて開いた同じアプリ。

/** この画面が2画面表示の片方として開かれているか */
export const isPane = window.parent !== window && new URLSearchParams(window.location.search).has('pane');

// ---------- 親側 ----------
let splitOpen = false;
const listeners = new Set<() => void>();

export const isSplitOpen = () => splitOpen;

export function setSplitOpen(open: boolean) {
  splitOpen = open;
  listeners.forEach(listener => listener());
}

export function useSplitOpen(): boolean {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    isSplitOpen,
  );
}

// ---------- 子から親への連絡 ----------
// home: ホーム画面にいて、閉じても失うものが無いか
export type PaneMessage = { type: 'mag-pane'; close: true } | { type: 'mag-pane'; home: boolean };

const tellShell = (message: PaneMessage) => window.parent.postMessage(message, window.location.origin);
export const closePane = () => tellShell({ type: 'mag-pane', close: true });
export const reportPaneHome = (home: boolean) => tellShell({ type: 'mag-pane', home });

// ---------- 子どうしの調整 ----------
/** もう一方の画面が、このセッションを開いているか */
export function isOpenInOtherPane(sessionId: string): boolean {
  if (!isPane) return false;
  const { frames } = window.parent;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i] !== window && frames[i].location.hash.includes(sessionId)) return true;
  }
  return false;
}

/**
 * ページ番号や選手名の付け替え・削除の直前に呼ぶ。
 * もう一方の画面が古い番号のまま保存すると別の選手の記録を上書きするため、開いている間は行わない。
 */
export function blockedByOtherPane(sessionId: string): boolean {
  if (!isOpenInOtherPane(sessionId)) return false;
  window.alert('もう一方の画面で同じセッションを開いています。そちらをホームに戻してから、もう一度お試しください。');
  return true;
}

// ペンを使っている間に、手のひらがもう一方の画面へ触れてもジェスチャーと取り違えないようにする
type Shell = Window & { magPenAt?: number };

export function markPenUse() {
  if (isPane) (window.parent as Shell).magPenAt = Date.now();
}

export function penUsedWithin(ms: number): boolean {
  return isPane && Date.now() - ((window.parent as Shell).magPenAt ?? 0) < ms;
}
