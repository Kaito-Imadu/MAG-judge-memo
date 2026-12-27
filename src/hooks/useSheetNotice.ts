import { useCallback, useState } from 'react';

const REMOVE_MS = 380; // index.css の sheet-remove と同じ長さ

// 「取り消す」で何を戻すか。info は取り消すものが無い知らせ
export type NoticeKind = 'removed' | 'pasted' | 'info';
export interface Notice { text: string; kind: NoticeKind }

/** 採点画面の下に出す知らせと、用紙が落ちて消える動き */
export function useSheetNotice() {
  // true の間は JudgeSheet の自動保存も止める（消した記録を書き戻さないため）
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const notify = useCallback((text: string, kind: NoticeKind) => setNotice({ text, kind }), []);
  const closeNotice = useCallback(() => setNotice(null), []);

  const remove = async (text: string, action: () => Promise<void>) => {
    setNotice(null);
    setRemoving(true);
    try {
      await new Promise(resolve => window.setTimeout(resolve, REMOVE_MS));
      await action();
      notify(text, 'removed');
    } finally {
      setRemoving(false);
    }
  };

  return { removing, notice, notify, remove, closeNotice };
}
