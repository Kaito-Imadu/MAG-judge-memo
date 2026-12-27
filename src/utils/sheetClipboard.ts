import { db, type ClipItem, type MemoRecord, type SheetClip } from '../db/database';
import type { Apparatus } from '../types';
import { APPARATUS_MAP } from '../constants/apparatus';

// 採点用紙のコピー・切り取りの控え。1回ぶんだけ持ち、セッションを移っても、アプリを閉じても残る。
const CLIP_ID = 'sheet';

export const readClip = () => db.clipboard.get(CLIP_ID);
export const discardClip = () => db.clipboard.delete(CLIP_ID);
export const markClipCut = (cut: boolean) => db.clipboard.update(CLIP_ID, { cut });

export function sheetLabel(name: string, apparatus: Apparatus, page: number) {
  const apparatusName = APPARATUS_MAP[apparatus].name;
  return name ? `「${name}」の${apparatusName}` : `${apparatusName}の${page}ページ目`;
}

/** 控えに入れる。貼り付けていない切り取りが残っていて、上書きをやめたときは null */
export async function holdClip(items: ClipItem[], cut: boolean): Promise<SheetClip | null> {
  const held = await readClip();
  if (held?.cut && !window.confirm(`切り取った${held.label}は、まだ貼り付けていません。\n続けると、${held.label}は消えて戻せません。続けますか？`)) {
    return null;
  }
  const label = items[0].label + (items.length > 1 ? ` ほか${items.length - 1}枚` : '');
  const clip: SheetClip = { id: CLIP_ID, items, label, cut };
  await db.clipboard.put(clip);
  return clip;
}

const isSameRecord = (a: MemoRecord, b: MemoRecord) =>
  a.id === b.id && new Date(a.updatedAt).getTime() === new Date(b.updatedAt).getTime();

export const isSameClip = (a: SheetClip, b: SheetClip) =>
  a.items.length === b.items.length && a.items.every((item, i) => isSameRecord(item.record, b.items[i].record));

/** 切り取りを取り消して元の場所へ戻したとき、控えをただのコピーにする */
export async function releaseCut(restored: (MemoRecord | undefined)[]) {
  const held = await readClip();
  if (held?.cut && held.items.every(({ record }) => restored.some(r => r && isSameRecord(r, record)))) {
    await markClipCut(false);
  }
}
