import { db } from '../db/database';

export const trialRecordId = (sessionId: string, athlete: string, apparatus: string) =>
  `trial:${sessionId}:${athlete}:${apparatus}`;

// 試技会モードの採点メモは選手名をキーに含むので、名簿と一緒に付け替える。
// 同じ名前の選手がいるときは、記録が混ざらないように何もせず false を返す。
export async function renameTrialAthlete(sessionId: string, from: string, to: string): Promise<boolean> {
  return db.transaction('rw', db.sessions, db.memoRecords, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session?.athletes.includes(from) || session.athletes.includes(to)) return false;
    const records = await db.memoRecords.where('sessionId').equals(sessionId)
      .filter(r => r.athleteName === from).toArray();
    await db.memoRecords.bulkDelete(records.map(r => r.id));
    await db.memoRecords.bulkPut(records.map(r => ({
      ...r,
      id: trialRecordId(sessionId, to, r.apparatus),
      athleteName: to,
    })));
    await db.sessions.update(sessionId, {
      athletes: session.athletes.map(name => name === from ? to : name),
    });
    return true;
  });
}

export async function moveTrialAthlete(sessionId: string, athlete: string, direction: -1 | 1) {
  await db.sessions.where('id').equals(sessionId).modify(session => {
    const from = session.athletes.indexOf(athlete);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= session.athletes.length) return;
    [session.athletes[from], session.athletes[to]] = [session.athletes[to], session.athletes[from]];
  });
}
