import { db, type MemoRecord, type SheetClip } from '../db/database';
import type { Apparatus, DigitalScores } from '../types';
import { APPARATUS_MAP } from '../constants/apparatus';
import { getEFinal } from './scoreCalc';

// 採点用紙のコピー・切り取りの控え。1枚だけ持ち、セッションを移っても、アプリを閉じても残る。
const CLIP_ID = 'sheet';

export const readClip = () => db.clipboard.get(CLIP_ID);
export const discardClip = () => db.clipboard.delete(CLIP_ID);
export const markClipCut = (cut: boolean) => db.clipboard.update(CLIP_ID, { cut });

export function sheetLabel(name: string, apparatus: Apparatus, page: number) {
  const apparatusName = APPARATUS_MAP[apparatus].name;
  return name ? `「${name}」の${apparatusName}` : `${apparatusName}の${page}ページ目`;
}

/** 控えに入れる。貼り付けていない切り取りが残っていて、上書きをやめたときは false */
export async function holdClip(clip: Omit<SheetClip, 'id'>): Promise<boolean> {
  const held = await readClip();
  if (held?.cut && !window.confirm(`切り取った${held.label}は、まだ貼り付けていません。\n続けると、${held.label}は消えて戻せません。続けますか？`)) {
    return false;
  }
  await db.clipboard.put({ ...clip, id: CLIP_ID });
  return true;
}

const isSameRecord = (a: MemoRecord, b: MemoRecord) =>
  a.id === b.id && new Date(a.updatedAt).getTime() === new Date(b.updatedAt).getTime();

/** 切り取りを取り消して元の場所へ戻したとき、控えをただのコピーにする */
export async function releaseCut(restored: MemoRecord | undefined) {
  const held = await readClip();
  if (held?.cut && restored && isSameRecord(held.record, restored)) await markClipCut(false);
}

// E 審判の人数が少ない用紙では、入りきらない E 点の代わりに E決定の値を残す
function fitScores(scores: DigitalScores, eJudgeCount: number, sameApparatus: boolean) {
  const reduced = scores.e.slice(eJudgeCount).some(v => typeof v === 'number');
  const fitted: DigitalScores = {
    ...scores,
    e: Array.from({ length: eJudgeCount }, (_, i) => scores.e[i]),
    eFinalManual: reduced ? getEFinal(scores) : scores.eFinalManual,
    // 項目は種目ごとに違う。合計の nd はそのまま残る
    ndItems: sameApparatus ? scores.ndItems : undefined,
  };
  return { fitted, reduced };
}

/** 控えの中身を target の用紙に入れた記録を作る。名前や所属は target のもの */
export function fillSheet(target: MemoRecord, source: MemoRecord, eJudgeCount: number) {
  const { strokes, lines, canvasW, canvasH, digitalScores, vaultView } = source;
  const sameApparatus = source.apparatus === target.apparatus;
  const scores = digitalScores && fitScores(digitalScores, eJudgeCount, sameApparatus);
  const record: MemoRecord = {
    ...target,
    strokes, lines, canvasW, canvasH,
    digitalScores: scores?.fitted,
    vaultView: sameApparatus ? vaultView : undefined,
    updatedAt: new Date(),
  };
  return { record, reduced: scores?.reduced ?? false };
}

export const sameContent = (a: MemoRecord, b: MemoRecord) =>
  JSON.stringify([a.strokes, a.lines, a.digitalScores]) === JSON.stringify([b.strokes, b.lines, b.digitalScores]);
