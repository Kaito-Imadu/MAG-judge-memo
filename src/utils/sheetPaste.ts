import { db, type ClipItem, type MemoRecord, type Rotation, type Session, type SheetClip } from '../db/database';
import type { Apparatus, DigitalScores } from '../types';
import { APPARATUS_MAP } from '../constants/apparatus';
import { hasMemoContent } from './memoContent';
import { getEFinal } from './scoreCalc';
import { isSameClip, markClipCut, readClip } from './sheetClipboard';
import { trialRecordId } from './trialAthletes';

const MAX_ROTATION = 10; // 1ローテの人数の上限

export interface PastePlan {
  records: MemoRecord[];
  rotations: Rotation[];   // 団体に入れるときに作るローテ
  athletes: string[];      // 試技会の名簿に足す選手
  reduced: boolean;        // E点を E決定の値にまとめた用紙がある
  warnings: string[];      // 貼り付ける前に確かめること
}

export interface PasteUndo { sessionId: string; plan: PastePlan; previous: (MemoRecord | undefined)[]; clip: SheetClip }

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

type Target = Pick<MemoRecord, 'id' | 'sessionId' | 'athleteName' | 'apparatus' | 'pageNumber' | 'digitalAthleteName' | 'rotationId'>;

// 控えの中身を target の用紙に入れた記録を作る。名前や所属は target のもの
function fillSheet(target: Target, source: MemoRecord, eJudgeCount: number) {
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

function buildPlan(session: Session, items: ClipItem[], targets: Target[]): PastePlan {
  const filled = items.map((item, i) => fillSheet(targets[i], item.record, session.eJudgeCount));
  const moved = items.filter((item, i) => item.record.apparatus !== targets[i].apparatus);
  const warnings: string[] = [];
  if (moved.length > 0) {
    const to = APPARATUS_MAP[targets[0].apparatus].name;
    warnings.push(items.length === 1
      ? `${items[0].label}の採点を、${to}の画面に貼り付けます。`
      : `${items.length}枚のうち${moved.length}枚は別の種目の採点ですが、${to}の画面に貼り付けます。`);
  }
  return {
    records: filled.map(f => f.record), rotations: [], athletes: [],
    reduced: filled.some(f => f.reduced), warnings,
  };
}

/** 開いている用紙に1枚を入れる */
export async function planPasteHere(session: Session, clip: SheetClip, target: Target): Promise<PastePlan> {
  const plan = buildPlan(session, clip.items.slice(0, 1), [target]);
  if (hasMemoContent(await db.memoRecords.get(target.id))) {
    plan.warnings.push('この画面に書いてある内容は、貼り付けた内容に置き換わります。');
  }
  return plan;
}

/** 大会モードの最後に、新しいページとして足す。teamName があれば、その団体のローテとして登録する */
export function planCompetitionPages(session: Session, clip: SheetClip, lastPage: number, teamName?: string): PastePlan {
  const { items } = clip;
  const rotations: Rotation[] = [];
  for (let i = 0; teamName && i < items.length; i += MAX_ROTATION) {
    rotations.push({
      id: crypto.randomUUID(),
      sessionId: session.id,
      order: Date.now() + rotations.length,
      athletes: items.slice(i, i + MAX_ROTATION).map(item => item.name),
      teamName,
      startPage: lastPage + i + 1,
      createdAt: new Date(),
    });
  }
  const plan = buildPlan(session, items, items.map((item, i) => {
    const pageNumber = lastPage + i + 1;
    return {
      id: `comp:${session.id}:${pageNumber}`, sessionId: session.id, athleteName: '', apparatus: session.apparatus!, pageNumber,
      digitalAthleteName: item.name || undefined, rotationId: rotations[Math.floor(i / MAX_ROTATION)]?.id,
    };
  }));
  return { ...plan, rotations };
}

/** 個別モードで、元と同じ種目の最後に新しいページとして足す */
export function planIndividualPages(session: Session, clip: SheetClip, lastPage: (a: Apparatus) => number): PastePlan {
  const last = new Map<Apparatus, number>();
  // 個別モードに選手名は無いので、名前だけの用紙は入れない
  const written = clip.items.filter(item => hasMemoContent(item.record));
  const items = written.length > 0 ? written : clip.items.slice(0, 1);
  return buildPlan(session, items, items.map(({ record: { apparatus } }) => {
    const pageNumber = (last.get(apparatus) ?? lastPage(apparatus)) + 1;
    last.set(apparatus, pageNumber);
    return { id: `individual:${session.id}:${apparatus}:${pageNumber}`, sessionId: session.id, athleteName: '', apparatus, pageNumber };
  }));
}

/** 試技会モードで、同じ名前の選手の同じ種目に入れる。名簿に無い選手は足す */
export async function planTrialSheets(session: Session, clip: SheetClip): Promise<PastePlan> {
  const existing = await db.memoRecords.where('sessionId').equals(session.id).toArray();
  const written = new Set(existing.filter(hasMemoContent).map(r => r.id));
  const used = new Set<string>();
  const targets = clip.items.map(({ name, record: { apparatus } }): Target => {
    const base = name || '名前なし';
    let athleteName = base;
    let id = trialRecordId(session.id, athleteName, apparatus);
    // 同じ選手の同じ種目が2枚あるときと、名前の無い用紙は、別の枠にする
    for (let n = 2; used.has(id) || (!name && written.has(id)); n++) {
      athleteName = `${base}（${n}）`;
      id = trialRecordId(session.id, athleteName, apparatus);
    }
    used.add(id);
    return { id, sessionId: session.id, athleteName, apparatus, pageNumber: 0 };
  });
  const plan = buildPlan(session, clip.items, targets);
  // 名前だけの用紙は、名簿に足すだけにする（いまある採点を白紙で消さない）
  const records = plan.records.filter(hasMemoContent);
  const replaced = records.filter(r => written.has(r.id));
  if (replaced.length > 0) {
    const names = replaced.slice(0, 5).map(r => `「${r.athleteName}」の${APPARATUS_MAP[r.apparatus].name}`).join('、');
    plan.warnings.push(`${names}${replaced.length > 5 ? ` ほか${replaced.length - 5}枚` : ''}には採点があり、貼り付けた内容に置き換わります。`);
  }
  const athletes = [...new Set(targets.map(t => t.athleteName))].filter(name => !session.athletes.includes(name));
  return { ...plan, records, athletes };
}

export async function commitPaste(sessionId: string, plan: PastePlan, clip: SheetClip): Promise<PasteUndo> {
  return db.transaction('rw', [db.sessions, db.memoRecords, db.rotations, db.clipboard], async () => {
    const previous = await db.memoRecords.bulkGet(plan.records.map(r => r.id));
    await db.memoRecords.bulkPut(plan.records);
    await db.rotations.bulkAdd(plan.rotations);
    if (plan.athletes.length > 0) {
      await db.sessions.where('id').equals(sessionId).modify(s => {
        s.athletes = [...new Set([...s.athletes, ...plan.athletes])];
      });
    }
    await markClipCut(false);
    return { sessionId, plan, previous, clip };
  });
}

const content = (r: MemoRecord) => JSON.stringify([r.strokes, r.lines, r.digitalScores]);

/** 貼り付けた後に書き足した用紙があるか */
export async function editedSincePaste({ plan }: PasteUndo): Promise<boolean> {
  const current = await db.memoRecords.bulkGet(plan.records.map(r => r.id));
  return current.some((r, i) => r && content(r) !== content(plan.records[i]));
}

export async function revertPaste({ sessionId, plan, previous, clip }: PasteUndo) {
  await db.transaction('rw', [db.sessions, db.memoRecords, db.rotations, db.clipboard], async () => {
    await db.memoRecords.bulkDelete(plan.records.map(r => r.id));
    await db.memoRecords.bulkPut(previous.filter(r => r !== undefined));
    await db.rotations.bulkDelete(plan.rotations.map(r => r.id));
    if (plan.athletes.length > 0) {
      // 足した選手に、貼り付けとは別の採点が付いていれば残す
      const kept = new Set((await db.memoRecords.where('sessionId').equals(sessionId).toArray()).map(r => r.athleteName));
      await db.sessions.where('id').equals(sessionId).modify(s => {
        s.athletes = s.athletes.filter(name => kept.has(name) || !plan.athletes.includes(name));
      });
    }
    const held = await readClip();
    if (clip.cut && held && isSameClip(held, clip)) await markClipCut(true);
  });
}
