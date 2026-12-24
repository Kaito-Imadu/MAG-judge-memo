import type { SessionScores } from '../hooks/useSessionScores';
import { APPARATUS_LIST, APPARATUS_MAP } from '../constants/apparatus';
import { getNDRules } from '../constants/deductions';
import { hasMemoContent } from './memoContent';
import { formatNatural, formatScore, E_FINAL_DECIMALS, FINAL_SCORE_DECIMALS } from './scoreCalc';
import { formatDate, sanitizeFilename, shareFiles } from './share';

const quote = (value: string) => /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** 得点を表計算ソフトで開ける CSV にする。1 行が 1 人 1 種目で、書き出した行数を返す */
export async function exportScoresCsv({ data, sessionName, sessionDate, eJudgeCount, athletes }: {
  data: SessionScores;
  sessionName: string;
  sessionDate: Date;
  eJudgeCount: number;
  athletes?: string[];   // 試技会モードの演技順。大会モードはページ順
}): Promise<number> {
  const entries = data.scored.filter(e => hasMemoContent(e.record));
  if (athletes) {
    const apparatusOrder = APPARATUS_LIST.map(a => a.code);
    entries.sort((a, b) => athletes.indexOf(a.record.athleteName) - athletes.indexOf(b.record.athleteName)
      || apparatusOrder.indexOf(a.record.apparatus) - apparatusOrder.indexOf(b.record.apparatus));
  } else {
    entries.sort((a, b) => a.record.pageNumber - b.record.pageNumber);
  }
  if (entries.length === 0) return 0;

  const teamOf = new Map(data.rotations.map(r => [r.id, r.teamName ?? '']));
  const judges = Array.from({ length: eJudgeCount }, (_, i) => i);
  const header = [
    athletes ? null : 'ページ', '選手', athletes ? null : '団体', '種目',
    'D', ...judges.map(i => `E${i + 1}`), 'E決定', 'ND', 'NDの内訳', '加点', '決定点',
  ];
  const rows = entries.map(({ record, d, eFinal, nd, bonusValue, final }) => {
    const items = record.digitalScores?.ndItems ?? {};
    const ndDetail = getNDRules(record.apparatus).flatMap(rule => rule.options
      .filter(o => items[o.key])
      .map(o => `${rule.label}${o.label && ` ${o.label}`}${items[o.key] > 1 ? `×${items[o.key]}` : ''}`));
    return [
      athletes ? null : String(record.pageNumber),
      athletes ? record.athleteName : record.digitalAthleteName ?? '',
      athletes ? null : teamOf.get(record.rotationId ?? '') ?? '',
      APPARATUS_MAP[record.apparatus].name,
      formatNatural(d),
      ...judges.map(i => formatNatural(record.digitalScores?.e[i])),
      formatScore(eFinal, E_FINAL_DECIMALS),
      formatNatural(nd ?? 0),
      ndDetail.join('・'),
      formatNatural(bonusValue),
      formatScore(final, FINAL_SCORE_DECIMALS),
    ];
  });
  const csv = [header, ...rows]
    .map(row => row.filter(cell => cell !== null).map(quote).join(',')).join('\r\n');
  const name = `${sanitizeFilename(sessionName)}_${formatDate(new Date(sessionDate))}_得点.csv`;
  // 先頭の BOM が無いと、Excel で日本語が文字化けする
  await shareFiles([new File([`\uFEFF${csv}\r\n`], name, { type: 'text/csv' })], name);
  return rows.length;
}
