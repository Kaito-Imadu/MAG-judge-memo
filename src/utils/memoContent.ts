import type { MemoRecord } from '../db/database';
import { hasAnyScore } from './scoreCalc';

// A name or default guide lines can exist before the judge records anything.
export function hasMemoContent(record?: MemoRecord): boolean {
  return !!record && (record.strokes.length > 0 || hasAnyScore(record.digitalScores));
}
