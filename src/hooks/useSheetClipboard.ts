import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type ClipItem, type SheetClip } from '../db/database';
import type { useSheetNotice } from './useSheetNotice';
import type { useSheetPageAction } from './useSheetPageAction';
import { hasMemoContent } from '../utils/memoContent';
import { holdClip, markClipCut, readClip } from '../utils/sheetClipboard';
import { commitPaste, editedSincePaste, revertPaste, type PastePlan, type PasteUndo } from '../utils/sheetPaste';

const ARRIVE_MS = 400; // index.css の sheet-arrive より少し長く

export interface SheetRef { recordId: string; name: string; label: string }

interface PasteResult {
  // 貼り付けた用紙を開く
  open: (plan: PastePlan) => void | Promise<unknown>;
  // 取り消した後に開く用紙を決める
  undone: () => void | Promise<unknown>;
}

interface CutOptions {
  // 開いている用紙も含むとき、消える動きを見せる
  animate: boolean;
  // 一覧で選んだとき、一覧を閉じる。名前だけの用紙も選べる
  leaveList?: () => void;
}

type Options = Pick<ReturnType<typeof useSheetNotice>, 'notify' | 'remove' | 'closeNotice'> &
  Pick<ReturnType<typeof useSheetPageAction>, 'run'>;

/** 用紙のコピー・切り取り・貼り付け。採点画面の「⋮」と一覧の両方から使う */
export function useSheetClipboard({ run, notify, remove, closeNotice }: Options) {
  const clip = useLiveQuery(readClip);
  const [pasted, setPasted] = useState<(PasteUndo & Pick<PasteResult, 'undone'>) | null>(null);
  // 中身を入れ替えた用紙を読み込み直すため、JudgeSheet の key に含める
  const [pasteRevision, setPasteRevision] = useState(0);
  const [arriving, setArriving] = useState(false);

  const hold = async (sheets: SheetRef[], cut: boolean, allowBlank: boolean): Promise<SheetClip | null> => {
    const records = await db.memoRecords.bulkGet(sheets.map(s => s.recordId));
    const items = sheets.flatMap(({ name, label }, i): ClipItem[] => {
      const record = records[i];
      return record ? [{ record, name, label }] : [];
    });
    if (items.length === 0 || (!allowBlank && !hasMemoContent(items[0].record))) {
      notify('この採点画面には、まだ何も書かれていません', 'info');
      return null;
    }
    return holdClip(items, cut);
  };

  const copy = (sheets: SheetRef[], leaveList?: () => void) => run(async () => {
    const held = await hold(sheets, false, !!leaveList);
    if (!held) return;
    leaveList?.();
    notify(`${held.label}をコピーしました。移した先の「⋮」か一覧から貼り付けられます`, 'info');
  });

  const cut = (sheets: SheetRef[], removeSheets: () => Promise<void>, { animate, leaveList }: CutOptions) => run(async () => {
    const held = await hold(sheets, true, !!leaveList);
    if (!held) return;
    try {
      const removal = remove(`${held.label}を切り取りました。移した先の「⋮」か一覧から貼り付けられます`, removeSheets, animate);
      leaveList?.();
      await removal;
    } catch (error) {
      await markClipCut(false); // 元の用紙は残っている
      throw error;
    }
  });

  const paste = (sessionId: string, makePlan: (clip: SheetClip) => PastePlan | Promise<PastePlan>, { open, undone }: PasteResult) =>
    run(async () => {
      const held = await readClip();
      if (!held) return;
      const plan = await makePlan(held);
      if (plan.warnings.length && !window.confirm(`${plan.warnings.join('\n')}\n貼り付けますか？`)) return;

      const undo = await commitPaste(sessionId, plan, held);
      // 前の内容を持った JudgeSheet を先に外してから、名前などの表示を更新する
      setPasteRevision(v => v + 1);
      setArriving(true);
      window.setTimeout(() => setArriving(false), ARRIVE_MS);
      await open(plan);
      setPasted({ ...undo, undone });
      notify(`${held.label}を貼り付けました${plan.reduced ? '（E審判の人数が違うため、E点はE決定の値にまとめました）' : ''}`, 'pasted');
    });

  const undoPaste = () => run(async () => {
    if (!pasted) return;
    if (await editedSincePaste(pasted) &&
        !window.confirm('貼り付けた後に書いた内容も消えます。貼り付けを取り消しますか？')) return;
    await revertPaste(pasted);
    setPasteRevision(v => v + 1);
    await pasted.undone();
    setPasted(null);
    closeNotice();
  });

  return { clip, arriving, pasteRevision, copy, cut, paste, undoPaste };
}
