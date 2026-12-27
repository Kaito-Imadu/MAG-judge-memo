import { db, type MemoRecord, type Rotation } from '../db/database';
import type { Apparatus } from '../types';

interface PageScope {
  sessionId: string;
  apparatus?: Apparatus; // 個別のみ種目ごとにページ番号を持つ
}

export interface PageRemoval {
  page: number;
  record?: MemoRecord;
  rosterSlot?: { rotation: Rotation; index: number };
}

export async function readSessionPages(sessionId: string) {
  const [records, rotations] = await Promise.all([
    db.memoRecords.where('sessionId').equals(sessionId).sortBy('pageNumber'),
    db.rotations.where('sessionId').equals(sessionId).sortBy('order'),
  ]);
  return { records, rotations };
}

type Roster = Pick<Rotation, 'startPage' | 'athletes'>;

// 1ローテ分の名簿を現在のページに合わせる。確実に判定できない場合は null（名簿はそのまま）。
function alignRoster(rotation: Rotation, records: MemoRecord[], byPage: Map<number, MemoRecord>): Roster | null {
  const { startPage, athletes } = rotation;
  const tagged = records.filter(r => r.rotationId === rotation.id);
  const start = tagged[0]?.pageNumber;
  const contiguous = start !== undefined && tagged.every((r, i) => r.pageNumber === start + i);
  if (start !== undefined && contiguous && tagged.length === athletes.length) {
    // 名前は採点画面で単独で変更できる。全枠のIDが一致すれば名前で推測する必要はない。
    return { startPage: start, athletes };
  }
  const intact = athletes.every((name, i) => {
    const record = byPage.get(startPage + i);
    return record && (!record.rotationId || record.rotationId === rotation.id) &&
      record.digitalAthleteName === name;
  }) && tagged.every(r => r.pageNumber >= startPage && r.pageNumber < startPage + athletes.length);
  if (intact) return { startPage, athletes };

  // 旧版の削除で途中のページだけ消えた名簿。所属が明示されたページが連続し、名前が元の名簿の部分列で、
  // 所属不明の同名ページも無い場合だけ、消えた行を落とす。
  if (start === undefined || !contiguous || tagged.length >= athletes.length) return null;
  if (records.some(r => !r.rotationId && r.digitalAthleteName && athletes.includes(r.digitalAthleteName))) return null;
  const names = tagged.map(r => r.digitalAthleteName ?? '');
  let previous = -1;
  for (const name of names) {
    previous = athletes.indexOf(name, previous + 1);
    if (!name || previous === -1) return null;
  }
  return { startPage: start, athletes: names };
}

// 旧版の削除は memoRecords だけを詰め、名簿と先頭ページを更新していなかった。
// 採点メモに明示された所属を優先し、確実に説明できる名簿だけを修復する。
// 判定できない名簿は従来どおりページ位置だけで扱い、削除そのものは止めない（現状より悪化させない）。
async function alignRosters(sessionId: string) {
  const { records, rotations } = await readSessionPages(sessionId);
  const byPage = new Map(records.map(r => [r.pageNumber, r]));
  const aligned = rotations.map(rotation => alignRoster(rotation, records, byPage) ?? rotation);

  // 修復後に範囲が重なるなら、どれかの推定が誤っている。修復せず元の名簿で扱う。
  const occupied = new Set<number>();
  const overlaps = aligned.some(({ startPage, athletes }) => athletes.some((_, i) => {
    if (occupied.has(startPage + i)) return true;
    occupied.add(startPage + i);
    return false;
  }));
  if (overlaps) return rotations;

  for (let i = 0; i < rotations.length; i++) {
    const rotation = rotations[i];
    const { startPage, athletes } = aligned[i];
    if (startPage !== rotation.startPage || athletes !== rotation.athletes) {
      await db.rotations.update(rotation.id, { startPage, athletes });
      rotations[i] = { ...rotation, startPage, athletes };
    }
  }
  return rotations;
}

async function shiftRecords(scope: PageScope, page: number, direction: -1 | 1) {
  const { sessionId, apparatus } = scope;
  const collection = apparatus
    ? db.memoRecords.where('[sessionId+apparatus]').equals([sessionId, apparatus])
    : db.memoRecords.where('sessionId').equals(sessionId);
  const records = await collection.filter(r => r.pageNumber >= page).toArray();
  const prefix = apparatus ? `individual:${sessionId}:${apparatus}` : `comp:${sessionId}`;

  // 全ての旧キーを先に解放する。主キーの辞書順では :10 は :2 より前になる。
  await db.memoRecords.bulkDelete(records.map(r => r.id));
  const moving = direction === 1 ? records : records.filter(r => r.pageNumber !== page);
  await db.memoRecords.bulkPut(moving.map(record => {
    const pageNumber = record.pageNumber + direction;
    return { ...record, id: `${prefix}:${pageNumber}`, pageNumber };
  }));
  return records.find(r => r.pageNumber === page);
}

async function removeMemoPage(scope: PageScope, page: number) {
  return db.transaction('rw', db.memoRecords, db.rotations, async () => {
    const rotations = scope.apparatus ? [] : await alignRosters(scope.sessionId);
    const record = await shiftRecords(scope, page, -1);
    const removal: PageRemoval = { page, record };
    for (const rotation of rotations) {
      const index = page - rotation.startPage;
      if (index < 0) {
        await db.rotations.update(rotation.id, { startPage: rotation.startPage - 1 });
      } else if (index < rotation.athletes.length) {
        removal.rosterSlot = { rotation, index };
        const athletes = rotation.athletes.filter((_, i) => i !== index);
        if (athletes.length) await db.rotations.update(rotation.id, { athletes });
        else await db.rotations.delete(rotation.id);
      }
    }
    return { removal, ...await readSessionPages(scope.sessionId) };
  });
}

// removeMemoPage のちょうど逆操作。削除後に編集されたページも、最新の内容を保ったまま元の番号へ送る。
// 名簿の修復は削除時に済んでいるので、ここで再判定はしない（判定が変わると取り消しがずれるため）。
async function restoreMemoPage(scope: PageScope, removal: PageRemoval) {
  return db.transaction('rw', db.memoRecords, db.rotations, async () => {
    const { page, record, rosterSlot } = removal;
    const rotations = scope.apparatus ? [] : (await readSessionPages(scope.sessionId)).rotations;
    await shiftRecords(scope, page, 1);
    if (record) await db.memoRecords.add(record);
    for (const rotation of rotations) {
      if (rotation.id !== rosterSlot?.rotation.id && rotation.startPage >= page) {
        await db.rotations.update(rotation.id, { startPage: rotation.startPage + 1 });
      }
    }
    if (rosterSlot) {
      const { rotation, index } = rosterSlot;
      const current = rotations.find(r => r.id === rotation.id);
      if (current) {
        const athletes = [...current.athletes];
        athletes.splice(index, 0, rotation.athletes[index]);
        await db.rotations.update(rotation.id, { athletes });
      } else {
        await db.rotations.add(rotation);
      }
    }
    return readSessionPages(scope.sessionId);
  });
}

/** 複数のページをまとめて削除する。後ろから消すので、page は元の番号のまま使える */
export async function removeMemoPages(scope: PageScope, pages: number[]) {
  return db.transaction('rw', db.memoRecords, db.rotations, async () => {
    const removals: PageRemoval[] = [];
    for (const page of [...pages].sort((a, b) => b - a)) {
      removals.push((await removeMemoPage(scope, page)).removal);
    }
    return { removals, ...await readSessionPages(scope.sessionId) };
  });
}

/** removeMemoPages の逆操作。消した順の逆に戻す */
export async function restoreMemoPages(scope: PageScope, removals: PageRemoval[]) {
  return db.transaction('rw', db.memoRecords, db.rotations, async () => {
    for (const removal of [...removals].reverse()) await restoreMemoPage(scope, removal);
    return readSessionPages(scope.sessionId);
  });
}
