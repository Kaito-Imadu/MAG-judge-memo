import { db } from '../db/database';
import type { MemoRecord, Rotation, Session } from '../db/database';
import { APPARATUS_MAP } from '../constants/apparatus';
import { formatDate, shareFiles } from './share';

const APP_ID = 'mag-judge-memo';
const FORMAT = 1;

export interface Backup {
  sessions: Session[];
  memoRecords: MemoRecord[];
  rotations: Rotation[];
}

export async function exportBackup(): Promise<number> {
  const data = await db.transaction('r', db.sessions, db.memoRecords, db.rotations, async () => ({
    sessions: await db.sessions.toArray(),
    memoRecords: await db.memoRecords.toArray(),
    rotations: await db.rotations.toArray(),
  }));
  if (data.sessions.length === 0) return 0;
  const name = `MAG採点メモ_バックアップ_${formatDate(new Date())}.json`;
  const json = JSON.stringify({ app: APP_ID, format: FORMAT, exportedAt: new Date(), ...data });
  await shareFiles([new File([json], name, { type: 'application/json' })], name);
  return data.sessions.length;
}

type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isDate = (v: unknown) => isText(v) && !Number.isNaN(Date.parse(v));
const isApparatus = (v: unknown) => isText(v) && Object.hasOwn(APPARATUS_MAP, v);

const isSession = (v: unknown) => isObject(v)
  && isText(v.id) && isText(v.name) && isDate(v.date)
  && ['trial', 'competition', 'individual'].includes(v.mode as string)
  && ['D', 'E', 'D/E'].includes(v.judgeMode as string)
  && typeof v.eJudgeCount === 'number'
  && Array.isArray(v.athletes) && v.athletes.every(isText)
  && (v.apparatus === undefined || isApparatus(v.apparatus));

const isRecord = (v: unknown) => isObject(v)
  && isText(v.id) && isText(v.sessionId) && isText(v.athleteName) && isDate(v.updatedAt)
  && isApparatus(v.apparatus) && Number.isInteger(v.pageNumber)
  && Array.isArray(v.strokes) && v.strokes.every(s => isObject(s) && Array.isArray(s.points))
  && (v.digitalScores === undefined || (isObject(v.digitalScores) && Array.isArray(v.digitalScores.e)));

const isRotation = (v: unknown) => isObject(v)
  && isText(v.id) && isText(v.sessionId) && isDate(v.createdAt)
  && typeof v.order === 'number' && Number.isInteger(v.startPage)
  && Array.isArray(v.athletes) && v.athletes.every(isText);

/** バックアップを読む。このアプリのものでない、または壊れているファイルは例外にする */
export async function readBackup(file: File): Promise<Backup> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('このファイルは読み込めません。バックアップの .json ファイルを選んでください。');
  }
  if (!isObject(data) || data.app !== APP_ID) {
    throw new Error('採点メモのバックアップではありません。');
  }
  if (typeof data.format !== 'number' || data.format > FORMAT) {
    throw new Error('新しい版のアプリで作られたバックアップです。アプリを更新してから読み込んでください。');
  }
  const { sessions, memoRecords, rotations } = data;
  if (!Array.isArray(sessions) || !Array.isArray(memoRecords) || !Array.isArray(rotations)
    || !sessions.every(isSession) || !memoRecords.every(isRecord) || !rotations.every(isRotation)) {
    throw new Error('バックアップの内容が壊れています。');
  }
  return {
    sessions: sessions.map(s => ({ ...s, date: new Date(s.date) })),
    memoRecords: memoRecords.map(r => ({ ...r, updatedAt: new Date(r.updatedAt) })),
    rotations: rotations.map(r => ({ ...r, createdAt: new Date(r.createdAt) })),
  };
}

/** 端末にすでにあるセッションの id */
export async function findExisting(backup: Backup): Promise<Set<string>> {
  const found = await db.sessions.bulkGet(backup.sessions.map(s => s.id));
  return new Set(found.flatMap(s => s ? [s.id] : []));
}

/** セッション単位で取り込む。replace なら同じセッションをバックアップの内容に入れ替え、そうでなければ端末のものを残す */
export async function restoreBackup(backup: Backup, replace: boolean): Promise<number> {
  return db.transaction('rw', db.sessions, db.memoRecords, db.rotations, async () => {
    const existing = await findExisting(backup);
    const ids = new Set(backup.sessions.map(s => s.id).filter(id => replace || !existing.has(id)));
    for (const table of [db.memoRecords, db.rotations]) {
      await table.where('sessionId').anyOf([...ids]).delete();
    }
    await db.sessions.bulkPut(backup.sessions.filter(s => ids.has(s.id)));
    await db.memoRecords.bulkPut(backup.memoRecords.filter(r => ids.has(r.sessionId)));
    await db.rotations.bulkPut(backup.rotations.filter(r => ids.has(r.sessionId)));
    return ids.size;
  });
}

/** 空き容量が減ったときにブラウザが記録を消さないよう頼む。許可されるかは端末が決める */
export async function requestPersistence(): Promise<boolean> {
  try {
    return await navigator.storage.persisted() || await navigator.storage.persist();
  } catch {
    return false;
  }
}
