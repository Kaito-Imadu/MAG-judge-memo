import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type MemoRecord } from '../db/database';
import type { useSheetNotice } from './useSheetNotice';
import type { useSheetPageAction } from './useSheetPageAction';
import { APPARATUS_MAP } from '../constants/apparatus';
import { hasMemoContent } from '../utils/memoContent';
import { fillSheet, holdClip, markClipCut, readClip, sameContent } from '../utils/sheetClipboard';

const ARRIVE_MS = 400; // index.css の sheet-arrive より少し長く

interface Sheet { recordId: string; name: string; label: string }

interface PasteResult {
  // 貼り付けた用紙を開く
  open: () => void | Promise<unknown>;
  // 取り消した後に開く用紙を決める
  undone: () => void | Promise<unknown>;
}

interface Pasted extends PasteResult { record: MemoRecord; previous?: MemoRecord; wasCut: boolean }

type Options = Pick<ReturnType<typeof useSheetNotice>, 'notify' | 'remove' | 'closeNotice'> &
  Pick<ReturnType<typeof useSheetPageAction>, 'run'>;

/** 採点画面の「⋮」から使う、用紙のコピー・切り取り・貼り付け */
export function useSheetClipboard({ run, notify, remove, closeNotice }: Options) {
  const clip = useLiveQuery(readClip);
  const [pasted, setPasted] = useState<Pasted | null>(null);
  // 中身を入れ替えた用紙を読み込み直すため、JudgeSheet の key に含める
  const [pasteRevision, setPasteRevision] = useState(0);
  const [arriving, setArriving] = useState(false);

  const hold = async ({ recordId, name, label }: Sheet, cut: boolean) => {
    const record = await db.memoRecords.get(recordId);
    if (!record || !hasMemoContent(record)) {
      notify('この採点画面には、まだ何も書かれていません', 'info');
      return false;
    }
    return holdClip({ record, name, label, cut });
  };

  const copy = (sheet: Sheet) => run(async () => {
    if (await hold(sheet, false)) notify(`${sheet.label}をコピーしました。貼り付けは、移した先の「⋮」から`, 'info');
  });

  const cut = (sheet: Sheet, removeSheet: () => Promise<void>) => run(async () => {
    if (!await hold(sheet, true)) return;
    try {
      await remove(`${sheet.label}を切り取りました。貼り付けは、移した先の「⋮」から`, removeSheet);
    } catch (error) {
      await markClipCut(false); // 元の用紙は残っている
      throw error;
    }
  });

  const paste = (target: MemoRecord, eJudgeCount: number, result: PasteResult) => run(async () => {
    const held = await readClip();
    if (!held) return;
    const previous = await db.memoRecords.get(target.id);
    const warnings: string[] = [];
    if (held.record.apparatus !== target.apparatus) {
      warnings.push(`${held.label}の採点を、${APPARATUS_MAP[target.apparatus].name}の画面に貼り付けます。`);
    }
    if (hasMemoContent(previous)) warnings.push('この画面に書いてある内容は、貼り付けた内容に置き換わります。');
    if (warnings.length && !window.confirm(`${warnings.join('\n')}\n貼り付けますか？`)) return;

    const { record, reduced } = fillSheet(target, held.record, eJudgeCount);
    await db.transaction('rw', db.memoRecords, db.clipboard, async () => {
      await db.memoRecords.put(record);
      await markClipCut(false);
    });
    // 前の内容を持った JudgeSheet を先に外してから、名前などの表示を更新する
    setPasteRevision(v => v + 1);
    setArriving(true);
    window.setTimeout(() => setArriving(false), ARRIVE_MS);
    await result.open();
    setPasted({ ...result, record, previous, wasCut: held.cut });
    notify(`${held.label}を貼り付けました${reduced ? '（E審判の人数が違うため、E点はE決定の値にまとめました）' : ''}`, 'pasted');
  });

  const undoPaste = () => run(async () => {
    if (!pasted) return;
    const { record, previous, wasCut, undone } = pasted;
    const current = await db.memoRecords.get(record.id);
    if (current && !sameContent(current, record) &&
        !window.confirm('貼り付けた後に書いた内容も消えます。貼り付けを取り消しますか？')) return;
    await db.transaction('rw', db.memoRecords, db.clipboard, async () => {
      if (previous) await db.memoRecords.put(previous);
      else await db.memoRecords.delete(record.id);
      if (wasCut) await markClipCut(true);
    });
    setPasteRevision(v => v + 1);
    await undone();
    setPasted(null);
    closeNotice();
  });

  return { clip, arriving, pasteRevision, copy, cut, paste, undoPaste };
}
