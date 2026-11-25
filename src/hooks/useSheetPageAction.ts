import { useRef, useState } from 'react';
import type { JudgeSheetHandle } from '../components/JudgeSheet';
import { AmbiguousRosterError } from '../utils/memoPages';

export function useSheetPageAction() {
  const sheetRef = useRef<JudgeSheetHandle>(null);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => void | Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await sheetRef.current?.flush();
      await action();
    } catch (err) {
      window.alert(err instanceof AmbiguousRosterError ? err.message :
        'ページの操作を完了できませんでした。記録を確認して、もう一度お試しください。');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return { sheetRef, busy, run };
}
