import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { db } from '../db/database';
import { isPane } from '../utils/splitView';

interface Props {
  recordId: string;
  // 用紙を開く直前に呼ぶ。もう一方の画面で変わった内容を読み直すために使う
  onEnter?: () => Promise<unknown>;
  onOpenList: () => void;
  onHome: () => void;
  children: ReactNode;
}

const NOTICE_DELAY = 300;

// JudgeSheet は用紙を丸ごと上書き保存する。同じ用紙を2画面で開くと片方の記入が消えるため、
// 先に開いた画面が離れるまで待つ。1画面のときは何もしない。
export default function SheetGate(props: Props) {
  return isPane && 'locks' in navigator ? <PaneGate key={props.recordId} {...props} /> : props.children;
}

function PaneGate({ recordId, onEnter, onOpenList, onHome, children }: Props) {
  const [state, setState] = useState<'pending' | 'waiting' | 'ready' | 'failed'>('pending');
  const enter = useRef(onEnter);

  useEffect(() => {
    let left = false;
    const leave = new AbortController();
    let release = () => {};
    const timer = window.setTimeout(() => setState(s => s === 'pending' ? 'waiting' : s), NOTICE_DELAY);
    navigator.locks.request(`mag-sheet:${recordId}`, { signal: leave.signal }, async () => {
      if (left) return;
      const released = new Promise<void>(resolve => { release = resolve; });
      await enter.current?.();
      if (!left) setState('ready');
      await released;
    }).catch(() => { if (!left) setState('failed'); });
    return () => {
      left = true;
      window.clearTimeout(timer);
      leave.abort();
      // JudgeSheet が離れるときに始めた保存が終わってから、もう一方の画面へ渡す
      window.setTimeout(() => {
        void db.memoRecords.where('id').equals(recordId).count().catch(() => {}).then(release);
      });
    };
  }, [recordId]);

  if (state === 'ready') return children;
  if (state === 'pending') return null;
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-4 bg-white p-6 text-center dark:bg-gray-950 dark:text-gray-200">
      <p className="max-w-sm font-bold">
        {state === 'failed' ? '採点メモを読み込めませんでした。' : 'もう一方の画面で開いている用紙です。'}
      </p>
      {state === 'waiting' && (
        <p className="max-w-sm text-sm text-gray-600 dark:text-gray-300">
          記入が消えないよう、同じ用紙は片方でだけ開けます。向こうが別の用紙へ移ると、ここに表示されます。
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <button onClick={onOpenList} className="min-h-11 rounded-lg bg-accent px-5 text-sm font-bold text-white">別の用紙を選ぶ</button>
        <button onClick={onHome} className="min-h-11 rounded-lg border border-gray-300 px-5 text-sm font-bold dark:border-gray-600">ホームに戻る</button>
      </div>
    </div>
  );
}
