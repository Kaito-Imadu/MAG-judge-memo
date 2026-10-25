import type { ECutRule } from '../types';
import { defaultECut, normalizeECutRule } from '../utils/scoreCalc';

interface Props {
  eJudgeCount: number;
  value: ECutRule | undefined;   // undefined = 標準ルール
  onChange: (next: ECutRule | undefined) => void;
}

// E決定の計算方法（標準 / カスタムカット）を選ぶ。セッション作成・編集で共用。
export default function ECutRuleEditor({ eJudgeCount, value, onChange }: Props) {
  const isCustom = !!value;
  const std = defaultECut(eJudgeCount);
  const current = value ?? std;
  const maxTotal = Math.max(0, eJudgeCount - 1);
  const remaining = eJudgeCount - current.high - current.low;

  const setCut = (patch: Partial<ECutRule>) => {
    onChange(normalizeECutRule({ ...current, ...patch }, eJudgeCount));
  };

  const describe = (r: ECutRule) =>
    r.high === 0 && r.low === 0 ? '全員平均' : `最高${r.high}・最低${r.low}を除外して平均`;

  const selectClass = 'px-2 py-1.5 min-h-[40px] rounded-lg border border-gray-300 dark:border-gray-600 '
    + 'bg-white dark:bg-gray-700 dark:text-gray-100 text-sm font-bold text-center focus:outline-none focus:border-accent '
    + 'disabled:opacity-40';

  return (
    <div className="p-3 rounded-lg border border-gray-200 dark:border-gray-700">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm text-gray-600 dark:text-gray-300">E決定の計算:</span>
        <button onClick={() => onChange(undefined)}
          className={`px-4 py-1.5 rounded-l-lg text-sm font-semibold border ${
            !isCustom ? 'bg-primary text-white border-primary' : 'text-gray-500 border-gray-300'
          }`}>標準</button>
        <button onClick={() => onChange(normalizeECutRule(std, eJudgeCount))}
          className={`px-4 py-1.5 rounded-r-lg text-sm font-semibold border border-l-0 ${
            isCustom ? 'bg-primary text-white border-primary' : 'text-gray-500 border-gray-300'
          }`}>カスタム</button>
      </div>

      {isCustom ? (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-gray-600 dark:text-gray-300">最高</span>
          <select value={current.high} disabled={maxTotal === 0}
            onChange={e => setCut({ high: parseInt(e.target.value, 10) })} className={selectClass}>
            {Array.from({ length: maxTotal - current.low + 1 }, (_, i) => (
              <option key={i} value={i}>{i}</option>
            ))}
          </select>
          <span className="text-sm text-gray-600 dark:text-gray-300">人・最低</span>
          <select value={current.low} disabled={maxTotal === 0}
            onChange={e => setCut({ low: parseInt(e.target.value, 10) })} className={selectClass}>
            {Array.from({ length: maxTotal - current.high + 1 }, (_, i) => (
              <option key={i} value={i}>{i}</option>
            ))}
          </select>
          <span className="text-sm text-gray-600 dark:text-gray-300">人をカット</span>
          <span className="text-xs text-gray-400 w-full mt-1">
            E審判{eJudgeCount}人のうち残り{remaining}人の平均。入力が{current.high + current.low}人以下の間は全員平均。
          </span>
        </div>
      ) : (
        <div className="text-xs text-gray-400">
          E審判{eJudgeCount}人: {describe(std)}（1〜3人は全員平均、4〜6人は最高1・最低1カット）
        </div>
      )}
    </div>
  );
}
