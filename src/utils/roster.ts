import { db, type MemoRecord, type Rotation, type Session } from '../db/database';
import { hasMemoContent } from './memoContent';
import { readSessionPages } from './memoPages';

/** ローテ（またはローテに入っていないページの並び）の区切り。次の区切りまでの選手がここに入る */
export interface RosterHead { kind: 'head'; key: string; rotation?: Rotation; teamName: string }
/** 選手1人（1ページ）。page は編集前のページ番号で、足したばかりの選手には無い */
export interface RosterRow { kind: 'row'; key: string; name: string; page?: number; hasContent: boolean }
export type RosterItem = RosterHead | RosterRow;

export interface RosterDraft { items: RosterItem[]; signature: string }

type Pages = Awaited<ReturnType<typeof readSessionPages>>;

// 編集を始めてから保存するまでに、もう一方の画面などで内容が変わっていないかを確かめる
const signatureOf = ({ records, rotations }: Pages) => JSON.stringify([
  records.map(r => [r.id, new Date(r.updatedAt).getTime()]),
  rotations.map(r => [r.id, r.startPage, r.athletes, r.teamName]),
]);

/** 大会モードの全選手を、ページ順に1つの並びにする */
export async function loadRoster(sessionId: string): Promise<RosterDraft> {
  const pages = await db.transaction('r', db.memoRecords, db.rotations, () => readSessionPages(sessionId));
  const { records, rotations } = pages;
  const byPage = new Map(records.map(r => [r.pageNumber, r]));
  const lastPage = Math.max(0, ...byPage.keys(), ...rotations.map(r => r.startPage + r.athletes.length - 1));

  const items: RosterItem[] = [];
  let current: string | null | undefined;
  for (let page = 1; page <= lastPage; page++) {
    const record = byPage.get(page);
    const rotation = rotations.find(r => r.id === record?.rotationId)
      ?? rotations.find(r => page >= r.startPage && page < r.startPage + r.athletes.length);
    const id = rotation?.id ?? null;
    if (id !== current) items.push({ kind: 'head', key: `h${page}`, rotation, teamName: rotation?.teamName ?? '' });
    current = id;
    // 採点画面で直した名前は記録にだけ入っているので、そちらを優先する
    const name = record?.digitalAthleteName?.trim() || rotation?.athletes[page - rotation.startPage]?.trim() || '';
    items.push({ kind: 'row', key: `p${page}`, name, page, hasContent: hasMemoContent(record) });
  }
  return { items, signature: signatureOf(pages) };
}

/** 編集後の並びでページ番号を振り直す。採点メモは選手と一緒に動く。戻り値は 編集前のページ → 編集後のページ */
export async function saveRoster({ id: sessionId, apparatus }: Session, { items, signature }: RosterDraft): Promise<Map<number, number>> {
  return db.transaction('rw', db.memoRecords, db.rotations, async () => {
    const pages = await readSessionPages(sessionId);
    if (signatureOf(pages) !== signature) throw new Error('編集中に採点の内容が変わりました。閉じてから、もう一度開いてください。');
    const byPage = new Map(pages.records.map(r => [r.pageNumber, r]));

    const moved = new Map<number, number>();
    const records: MemoRecord[] = [];
    const rotations: Rotation[] = [];
    let head: RosterHead | undefined;
    let rotation: Rotation | undefined;
    let page = 0;
    for (const item of items) {
      if (item.kind === 'head') {
        head = item;
        rotation = undefined;
        continue;
      }
      const name = item.name.trim();
      if (item.page === undefined && !name) continue; // 名前を入れずに残った追加行
      page += 1;
      if (item.page !== undefined) moved.set(item.page, page);

      const teamName = head?.teamName.trim() || undefined;
      if (!rotation && (head?.rotation || teamName)) {
        const base = head?.rotation;
        const reuse = base && !rotations.some(r => r.id === base.id);
        rotation = {
          id: reuse ? base.id : crypto.randomUUID(),
          sessionId,
          order: reuse ? base.order : Date.now() + rotations.length,
          createdAt: reuse ? base.createdAt : new Date(),
          athletes: [],
          teamName,
          startPage: page,
        };
        rotations.push(rotation);
      }
      rotation?.athletes.push(name);

      const record = item.page === undefined ? undefined : byPage.get(item.page);
      if (!record && !rotation && !name) continue; // 何も書いていない空のページ
      records.push({
        athleteName: '', apparatus: apparatus!, strokes: [], updatedAt: new Date(),
        ...record,
        id: `comp:${sessionId}:${page}`, sessionId, pageNumber: page,
        digitalAthleteName: name || undefined, rotationId: rotation?.id,
      });
    }
    await db.memoRecords.where('sessionId').equals(sessionId).delete();
    await db.rotations.where('sessionId').equals(sessionId).delete();
    await db.memoRecords.bulkPut(records);
    await db.rotations.bulkPut(rotations);
    return moved;
  });
}
