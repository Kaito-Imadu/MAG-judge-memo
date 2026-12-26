import { useState } from 'react';
import type { DigitalScores, Apparatus } from '../types';
import { calcEFinal, calcFinal, formatScore, formatNatural, formatBonus, roundN, E_FINAL_DECIMALS, FINAL_SCORE_DECIMALS } from '../utils/scoreCalc';
import ScoreNumpad from './ScoreNumpad';
import NDItemPanel from './NDItemPanel';
import { getNDRules } from '../constants/deductions';
import { loadJudgeSettings } from '../utils/settings';
import type { LiveRank } from '../hooks/useSessionScores';

interface Props {
  value: DigitalScores;
  eJudgeCount: number;
  apparatus?: Apparatus;
  // 同一セッション・同一種目での決定点の暫定順位。null なら表示しない
  rank?: LiveRank | null;
  onChange: (next: DigitalScores) => void;
}

type CellKind = 'd' | 'nd' | 'eFinal' | 'final' | 'e' | 'bonus';
interface Editing { kind: CellKind; index?: number; }

// 上段: E1..EN
// 下段: D / E決定 / ND / 加点 / 決定点
// セルタップ → ScoreNumpad ポップアップ。E決定/決定点は自動計算（手動上書き可）。
export default function ScoreInputBar({ value, eJudgeCount, apparatus, rank, onChange }: Props) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [ndRevision, setNdRevision] = useState(0);

  // あん馬は加点 +0.1 を扱わない
  const bonusDisabled = apparatus === 'PH';

  // eJudgeCount=0 のときは E1..EN 行を非表示（個別モード用: E決定を直接入力する想定）
  const showEJudges = eJudgeCount > 0;
  const directEFinalInput = !showEJudges;
  // E配列を必ず eJudgeCount に揃える（人数変更後の安全策）
  const eArr = (() => {
    const arr = value.e.slice(0, eJudgeCount);
    while (arr.length < eJudgeCount) arr.push(undefined);
    return arr;
  })();
  const normalized: DigitalScores = {
    ...value,
    e: eArr,
    // PH では bonus を計算に反映させない
    bonus: bonusDisabled ? false : value.bonus,
  };

  const eCount = eArr.filter(v => v !== undefined).length;
  const eAuto = calcEFinal(eArr);
  const eFinalDisplay = typeof normalized.eFinalManual === 'number' ? normalized.eFinalManual : eAuto;
  const finalAuto = calcFinal(normalized, apparatus);
  const finalDisplay = finalAuto;

  const cellKey = (c: Editing) => `${c.kind}:${c.index ?? ''}`;

  // テンキーを開いたまま続けて入力する順番。E決定は E1..EN が無いときだけ直接入力する
  const flow: Editing[] = [
    ...eArr.map((_, index): Editing => ({ kind: 'e', index })),
    { kind: 'd' },
    ...(directEFinalInput ? [{ kind: 'eFinal' } as const] : []),
    { kind: 'nd' },
  ];

  // 入力範囲: Eスコアは 0〜10、それ以外は 0以上のみ
  const cellRange = (c: Editing): { min: number; max?: number } => {
    if (c.kind === 'e' || c.kind === 'eFinal') return { min: 0, max: 10 };
    return { min: 0 };
  };

  const cellValue = (c: Editing): number | undefined => {
    if (c.kind === 'e') return c.index !== undefined ? eArr[c.index] : undefined;
    if (c.kind === 'd') return normalized.d;
    if (c.kind === 'nd') return normalized.nd;
    if (c.kind === 'eFinal') return normalized.eFinalManual;
    if (c.kind === 'final') return normalized.finalManual;
    if (c.kind === 'bonus') return normalized.bonusValue ?? 0.1;
    return undefined;
  };

  const cellLabel = (c: Editing): string => {
    if (c.kind === 'e') return `E${(c.index ?? 0) + 1}`;
    if (c.kind === 'd') return 'D';
    if (c.kind === 'nd') return 'ND';
    if (c.kind === 'eFinal') return directEFinalInput ? 'E決定' : 'E決定（手動上書き）';
    if (c.kind === 'final') return '決定点（手動上書き）';
    if (c.kind === 'bonus') return '加点（値）';
    return '';
  };

  const applyValue = (c: Editing, v: number | undefined): DigitalScores => {
    const next: DigitalScores = { ...normalized, e: [...eArr] };
    if (c.kind === 'e' && c.index !== undefined) next.e[c.index] = v;
    else if (c.kind === 'd') next.d = v;
    else if (c.kind === 'nd') { next.nd = v; next.ndItems = undefined; }
    else if (c.kind === 'eFinal') next.eFinalManual = v;
    else if (c.kind === 'final') next.finalManual = v;
    else if (c.kind === 'bonus') {
      if (typeof v === 'number' && v > 0) {
        next.bonus = true;
        next.bonusValue = v;
      } else {
        next.bonus = false;
        next.bonusValue = undefined;
      }
    }
    return next;
  };

  // テンキーから値が変わるたびに親state へ反映（自動保存）。OK は押さなくて良い。
  // E と D は 0.1 刻みなので、小数第1位まで入ったら次の空欄へ進む。すべて埋まっていれば動かない。
  const onLiveChange = (v: number | undefined, complete: boolean) => {
    if (!editing) return;
    onChange(applyValue(editing, v));
    if (!complete || (editing.kind !== 'e' && editing.kind !== 'd') || !loadJudgeSettings().autoAdvanceScore) return;
    const at = flow.findIndex(c => cellKey(c) === cellKey(editing));
    const nextEmpty = flow.slice(at + 1).find(c => cellValue(c) === undefined);
    if (nextEmpty) setEditing(nextEmpty);
  };

  // 選んだ項目の分だけ ND を増減する。先に手入力した分は残す
  const ndRules = getNDRules(apparatus);
  const ndSum = (items: Record<string, number>) =>
    ndRules.flatMap(rule => rule.options).reduce((sum, o) => sum + o.value * (items[o.key] ?? 0), 0);
  const changeNDItems = (items: Record<string, number>) => {
    const total = Math.max(0, (normalized.nd ?? 0) + ndSum(items) - ndSum(normalized.ndItems ?? {}));
    const empty = Object.keys(items).length === 0;
    setNdRevision(v => v + 1);
    onChange({
      ...normalized,
      nd: empty && total < 0.001 ? undefined : roundN(total, 3),
      ndItems: empty ? undefined : items,
    });
  };

  const toggleBonus = () => {
    onChange({ ...normalized, bonus: !normalized.bonus });
  };

  const cellBase = 'score-cell flex flex-col items-center justify-center border-r border-gray-300 dark:border-gray-700 last:border-r-0 px-1 select-none';
  const labelClass = 'text-xs font-semibold text-slate-600 dark:text-slate-300 leading-none mb-1';
  const valueClass = 'text-base font-mono font-semibold text-gray-900 dark:text-gray-100 leading-tight';
  const placeholderClass = 'text-base font-mono text-gray-300 dark:text-gray-600 leading-tight';

  const renderInputCell = (c: Editing, content: React.ReactNode, extra = '') => (
    <button
      key={cellKey(c)}
      onClick={() => setEditing(c)}
      className={`${cellBase} ${extra} h-full hover:bg-accent/5 active:bg-accent/10 transition-colors`}
      style={{ touchAction: 'manipulation' }}
    >
      <span className={labelClass}>
        {cellLabel(c).split('（')[0]}
        {((c.kind === 'final' && normalized.finalManual !== undefined) ||
          (c.kind === 'eFinal' && showEJudges && normalized.eFinalManual !== undefined)) &&
          <small className="ml-1 rounded border border-current px-1">手動</small>}
        {/* 全員分そろう前の E決定は途中の平均なので、何人分かを添える */}
        {c.kind === 'eFinal' && normalized.eFinalManual === undefined && eCount > 0 && eCount < eJudgeCount &&
          <small className="ml-1 font-bold text-amber-700 dark:text-amber-300">{eCount}/{eJudgeCount}人</small>}
      </span>
      {content}
    </button>
  );

  // E決定の表示桁数は入力人数・手動入力に関わらず常に小数第3位まで（計算は第4位以下を切り捨て）
  const decimals = E_FINAL_DECIMALS;

  return (
    <>
      <div className="score-strip border-t border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 shrink-0">
        {/* 上段: E1..EN（少し厚め） — eJudgeCount=0 のときは非表示 */}
        {showEJudges && (
          <div className="flex h-12" style={{ borderBottom: '1px solid var(--tw-color-gray-300, #d1d5db)' }}>
            {eArr.map((v, i) => renderInputCell(
              { kind: 'e', index: i },
              v !== undefined
                ? <span className={valueClass}>{formatNatural(v, 3)}</span>
                : <span className={placeholderClass}>―</span>,
              'flex-1',
            ))}
          </div>
        )}

        {/* 下段: D / E決定 / ND / 加点 / 決定点（少し厚め） */}
        <div className={`flex h-14 ${showEJudges ? 'border-t border-gray-300 dark:border-gray-700' : ''}`}>
          {renderInputCell(
            { kind: 'd' },
            // D/ND は入力値をそのまま表示（5.45 を 5.5 と丸めて見せない）
            normalized.d !== undefined
              ? <span className={valueClass}>{formatNatural(normalized.d, 3)}</span>
              : <span className={placeholderClass}>―</span>,
            bonusDisabled ? 'w-[18%]' : 'w-[14%]',
          )}
          {renderInputCell(
            { kind: 'eFinal' },
            eFinalDisplay !== undefined
              ? <span className={`${valueClass} ${showEJudges && typeof normalized.eFinalManual === 'number' ? 'text-accent' : ''}`}>{formatScore(eFinalDisplay, decimals)}</span>
              : <span className={placeholderClass}>―</span>,
            bonusDisabled ? 'w-[24%]' : 'w-[18%]',
          )}
          {renderInputCell(
            { kind: 'nd' },
            <span className={valueClass}>{formatNatural(normalized.nd ?? 0, 3)}</span>,
            bonusDisabled ? 'w-[16%]' : 'w-[12%]',
          )}
          {/* 加点セル（あん馬では非表示）。左右2つのボタンに分割して誤タップを防ぐ
              左（本体）: OFF↔ON をトグル（値は bonusValue ?? 0.1 を維持）
              右の ⋯: ScoreNumpad で加点値を任意に設定（幅44px × セル高さ56px のタッチ領域） */}
          {!bonusDisabled && (
            <div className={`w-[16%] min-w-24 shrink-0 h-full flex border-r border-gray-300 dark:border-gray-700 last:border-r-0 select-none transition-colors ${
              normalized.bonus ? 'bg-success/10' : ''
            }`}>
              <button
                onClick={toggleBonus}
                aria-pressed={normalized.bonus}
                className="min-w-0 flex-1 h-full flex flex-col items-center justify-center px-1 hover:bg-accent/5 active:bg-accent/10 transition-colors"
                style={{ touchAction: 'manipulation' }}
                aria-label={normalized.bonus ? '加点をOFFにする' : '加点をONにする'}
              >
                <span className={labelClass}>加点</span>
                <span className={`text-base font-mono font-semibold leading-tight ${
                  normalized.bonus
                    ? 'text-success'
                    : 'text-gray-300 dark:text-gray-600'
                }`}>
                  {normalized.bonus ? formatBonus(normalized.bonusValue ?? 0.1) : 'OFF'}
                </span>
              </button>
              <button
                onClick={() => setEditing({ kind: 'bonus' })}
                className="w-11 shrink-0 h-full flex items-center justify-center border-l border-gray-200 dark:border-gray-700
                           text-lg leading-none text-gray-500 dark:text-gray-400 hover:bg-gray-100 active:bg-gray-200 dark:hover:bg-gray-800 dark:active:bg-gray-700 transition-colors"
                style={{ touchAction: 'manipulation' }}
                title="加点値を変更"
                aria-label="加点値を変更"
              >
                ⋯
              </button>
            </div>
          )}
          {renderInputCell(
            { kind: 'final' },
            (typeof normalized.finalManual === 'number' || finalDisplay !== undefined)
              ? (
                // 決定点はマスの中央に置き、順位は右下に配置。
                // ラップ用の span を決定点と同じ高さにして、その bottom-0 を基準にすることで
                // 順位の下端を決定点の実際の下端（セル全体基準ではない）に正確に揃える。
                <span className="relative w-full flex justify-center">
                  <span className="text-lg font-mono font-bold leading-tight">{formatScore(finalDisplay, FINAL_SCORE_DECIMALS)}</span>
                  {rank && (
                    <span className={`absolute bottom-0 right-1.5 text-[13px] font-bold leading-none tabular-nums whitespace-nowrap pointer-events-none ${
                      rank.tied > 0
                        ? 'text-amber-800 dark:text-amber-300'
                        : 'text-gray-600 dark:text-gray-300'
                    }`}>
                      {`（${rank.rank}位${rank.tied > 0 ? `タイ${rank.tied + 1}人` : ''}`}
                      <span className="font-normal text-[12px] opacity-75">{` / ${rank.total}人`}</span>
                      {'）'}
                    </span>
                  )}
                </span>
              )
              : <span className={placeholderClass}>―</span>,
            'score-total flex-1',
          )}
        </div>
      </div>

      {editing && (
        <ScoreNumpad
          cellKey={cellKey(editing)}
          revision={editing.kind === 'nd' ? ndRevision : 0}
          cells={flow.some(c => cellKey(c) === cellKey(editing))
            ? flow.map(c => ({ key: cellKey(c), label: cellLabel(c), value: formatNatural(cellValue(c), 3) }))
            : []}
          onSelectCell={key => setEditing(flow.find(c => cellKey(c) === key) ?? null)}
          initial={cellValue(editing)}
          allowTwoDigitInteger={editing.kind === 'final'}
          label={cellLabel(editing)}
          min={cellRange(editing).min}
          max={cellRange(editing).max}
          onChange={onLiveChange}
          onClose={() => setEditing(null)}
          aside={ndRules.length > 0 && editing.kind !== 'bonus' && editing.kind !== 'final'
            ? <NDItemPanel rules={ndRules} items={normalized.ndItems ?? {}} onChange={changeNDItems} />
            : undefined}
        />
      )}
    </>
  );
}
