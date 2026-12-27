import { useState } from 'react';
import { db, type MemoRecord } from '../db/database';
import type { useSheetPageAction } from './useSheetPageAction';
import { useSheetClipboard } from './useSheetClipboard';
import { useSheetNotice } from './useSheetNotice';
import { APPARATUS_LIST } from '../constants/apparatus';
import type { Apparatus } from '../types';
import { hasMemoContent } from '../utils/memoContent';
import { releaseCut, sheetLabel } from '../utils/sheetClipboard';
import { trialRecordId } from '../utils/trialAthletes';

export const trialSheet = (sessionId: string, name: string, apparatus: Apparatus) =>
  ({ recordId: trialRecordId(sessionId, name, apparatus), name, label: sheetLabel(name, apparatus, 0) });

export const trialSheetsOf = (sessionId: string, names: string[]) =>
  names.flatMap(name => APPARATUS_LIST.map(a => trialSheet(sessionId, name, a.code)));

/** 試技会モードの用紙の削除・切り取り・貼り付け。名簿の画面と採点画面で使う。選手と種目の枠は残り、記録だけが動く */
export function useTrialSheets(run: ReturnType<typeof useSheetPageAction>['run']) {
  const sheetNotice = useSheetNotice();
  const clipboard = useSheetClipboard({ run, ...sheetNotice });
  const [removed, setRemoved] = useState<MemoRecord[]>([]);
  // 削除や取り消しのあと、同じ用紙を読み込み直す
  const [sheetRevision, setSheetRevision] = useState(0);

  const removeRecords = async (ids: string[]) => {
    const records = await db.memoRecords.bulkGet(ids);
    await db.memoRecords.bulkDelete(ids);
    setRemoved(records.filter(r => r !== undefined));
    setSheetRevision(v => v + 1);
  };

  const undoRemove = (reopen?: (record: MemoRecord) => void) => run(async () => {
    if (removed.length > 0) {
      const current = await db.memoRecords.bulkGet(removed.map(r => r.id));
      if (current.some(hasMemoContent) && !window.confirm('削除した後に書いた内容は消えます。元の記録に戻しますか？')) return;
      await db.memoRecords.bulkPut(removed);
      await releaseCut(removed);
      reopen?.(removed[0]);
      setRemoved([]);
      setSheetRevision(v => v + 1);
    }
    sheetNotice.closeNotice();
  });

  return { ...sheetNotice, ...clipboard, sheetRevision, removeRecords, undoRemove };
}
