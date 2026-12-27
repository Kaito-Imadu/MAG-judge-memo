import { useCallback, useState } from 'react';

const REMOVE_MS = 380; // index.css の sheet-remove と同じ長さ

// 「取り消す」で何を戻すか。info は取り消すものが無い知らせ
export type NoticeKind = 'removed' | 'pasted' | 'info';
export interface Notice { text: string; kind: NoticeKind }

/** 採点画面の下に出す知らせと、用紙が落ちて消える動き */
export function useSheetNotice() {
  // true の間は JudgeSheet の自動保存も止める（消した記録を書き戻さないため）
  const [removing, setRemoving] = useState(false);
  // 消える動きを見せている間
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const notify = useCallback((text: string, kind: NoticeKind) => setNotice({ text, kind }), []);
  const closeNotice = useCallback(() => setNotice(null), []);

  const remove = async (text: string, action: () => Promise<void>, animate = true) => {
    setNotice(null);
    setRemoving(true);
    setDropping(animate);
    try {
      // 動きを見せないときも、自動保存が止まるまで一拍待つ
      await new Promise(resolve => window.setTimeout(resolve, animate ? REMOVE_MS : 50));
      await action();
      notify(text, 'removed');
    } finally {
      setRemoving(false);
      setDropping(false);
    }
  };

  return { removing, dropping, notice, notify, remove, closeNotice };
}
