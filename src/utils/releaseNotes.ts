import changelog from '../../CHANGELOG.md?raw';
import { version } from '../../package.json';

// 更新後の最初の起動で、何が変わったかをホームに出す。文面は CHANGELOG.md をそのまま使う。

const SEEN_KEY = 'mag.seen-version';

export interface ReleaseNote { version: string; changes: string[] }

const notes: ReleaseNote[] = changelog.split(/^## /m).slice(1).map(section => ({
  version: section.match(/^[\d.]+/)?.[0] ?? '',
  changes: section.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2)),
}));

export function markVersionSeen() {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch { /* 保存できない端末では、次の起動でもう一度出る */ }
}

/**
 * 前に確認した版より後の変更点。確認済みなら null。
 * 確認した版の記録が無いときは seenBefore（すでに使っていた端末か）で、更新と初めての起動を見分ける。
 */
export function unseenNotes(seenBefore: boolean): ReleaseNote[] | null {
  let seen: string | null;
  try {
    seen = localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
  if (seen === version || (!seen && !seenBefore)) return null;
  const known = notes.findIndex(note => note.version === seen);
  return known > 0 ? notes.slice(0, known) : notes.slice(0, 1);
}
