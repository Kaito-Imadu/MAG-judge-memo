import { useCallback, useState } from 'react';

const REMOVE_MS = 380; // index.css の sheet-remove と同じ長さ

/** 採点画面からの削除。用紙が落ちて消える動きと、直後に出す「取り消す」つきの知らせを受け持つ */
export function useSheetRemoval() {
  // true の間は JudgeSheet の自動保存も止める（消した記録を書き戻さないため）
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<{ text: string } | null>(null);

  const remove = async (text: string, action: () => Promise<void>) => {
    setNotice(null);
    setRemoving(true);
    try {
      await new Promise(resolve => window.setTimeout(resolve, REMOVE_MS));
      await action();
      setNotice({ text });
    } finally {
      setRemoving(false);
    }
  };
  const closeNotice = useCallback(() => setNotice(null), []);

  return { removing, notice, remove, closeNotice };
}
