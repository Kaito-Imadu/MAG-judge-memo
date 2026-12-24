import type { DigitalScores, Apparatus } from '../types';

// E審判数ごとのE決定算出ルール
// 入力済みの E 点の件数で判定する（設定人数ではない）
// 1〜3件: 全員平均
// 4〜6件: 高低カット平均（最高1・最低1を除外して残りを平均）
// 件数に関わらず小数第4位以下は切り捨てて小数第3位までにする
// （採点規則 2025-2028 第6.2条: 例 8.7 / 8.7 / 8.6 → 8.666。四捨五入の 8.667 にはならない）
// それ以上は将来拡張用に7-10人=2/2カット相当の規則も入れておく
export function calcEFinal(eScores: (number | undefined)[]): number | undefined {
  const valid = eScores.filter((v): v is number => typeof v === 'number');
  if (valid.length === 0) return undefined;
  const n = valid.length;
  const sorted = [...valid].sort((a, b) => a - b);
  let trimmed: number[];
  if (n <= 3) {
    trimmed = sorted;
  } else if (n <= 6) {
    trimmed = sorted.slice(1, -1);
  } else {
    // 7人以上は高2低2カット（将来用）
    trimmed = sorted.slice(2, -2);
  }
  if (trimmed.length === 0) return undefined;
  return truncN(avg(trimmed), eFinalDecimals(eScores));
}

// E決定の計算・表示桁数。入力件数に関わらず常に小数第3位まで。
// 引数は互換のため残している（呼び出し側は件数を渡すが結果は変わらない）
export const E_FINAL_DECIMALS = 3;
export function eFinalDecimals(eScores?: (number | undefined)[]): number {
  void eScores;
  return E_FINAL_DECIMALS;
}

// あん馬は加点 を扱わない種目
export function isBonusApplicable(apparatus?: Apparatus): boolean {
  return apparatus !== 'PH';
}

// 加点の適用値を返す。bonus=false や PH では 0。
// bonus=true で bonusValue が未指定なら +0.1（従来仕様との後方互換）。
export function getBonusValue(s: DigitalScores | undefined, apparatus?: Apparatus): number {
  if (!s || !s.bonus) return 0;
  if (!isBonusApplicable(apparatus)) return 0;
  const v = typeof s.bonusValue === 'number' ? s.bonusValue : 0.1;
  return v > 0 ? v : 0;
}

// 表示用: +0.1 / +0.3 など。0 なら空文字。
export function formatBonus(v: number): string {
  if (!(v > 0)) return '';
  return `+${formatNatural(v, 3)}`;
}

// 決定点 = D + E決定 − ND + 加点
// finalManual が指定されていればそれを優先。
// E決定は eFinalManual があればそれ、なければ eScores から計算。
// 表示桁数は常に小数第3位まで。最低値は 0.000 にクランプ。
// apparatus が PH（あん馬）の場合は加点を無視。
export function calcFinal(s: DigitalScores, apparatus?: Apparatus): number | undefined {
  if (typeof s.finalManual === 'number') return Math.max(0, roundN(s.finalManual, 3));
  const eFinal = typeof s.eFinalManual === 'number' ? s.eFinalManual : calcEFinal(s.e);
  if (typeof s.d !== 'number' || typeof eFinal !== 'number') return undefined;
  const nd = typeof s.nd === 'number' ? s.nd : 0;
  const bonus = getBonusValue(s, apparatus);
  const raw = s.d + eFinal - nd + bonus;
  return Math.max(0, roundN(raw, 3));
}

// 決定点表示用桁数（常に3桁固定）
export const FINAL_SCORE_DECIMALS = 3;

// 表示用E決定（手動上書きを反映）
export function getEFinal(s: DigitalScores): number | undefined {
  if (typeof s.eFinalManual === 'number') return s.eFinalManual;
  return calcEFinal(s.e);
}

export function emptyScores(eJudgeCount: number): DigitalScores {
  return {
    e: Array(eJudgeCount).fill(undefined),
    bonus: false,
  };
}

// 何か1つでも値が入っているか（保存判定用）
export function hasAnyScore(s: DigitalScores | undefined): boolean {
  if (!s) return false;
  if (typeof s.d === 'number') return true;
  if (typeof s.nd === 'number') return true;
  if (typeof s.eFinalManual === 'number') return true;
  if (typeof s.finalManual === 'number') return true;
  if (s.bonus) return true;
  if (s.e.some(v => typeof v === 'number')) return true;
  return false;
}

// 表示用フォーマッタ: 指定桁の小数点以下を保持。値が undefined なら空文字。
export function formatScore(v: number | undefined, digits = 3): string {
  if (typeof v !== 'number' || Number.isNaN(v)) return '';
  return v.toFixed(digits);
}

// 小数部の桁数（最大 maxDigits）。浮動小数の誤差は maxDigits で丸めてから数える
export function decimalPlaces(v: number, maxDigits = 3): number {
  const s = String(Number(v.toFixed(maxDigits)));
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

// 表示用フォーマッタ（自然桁）: 最低1桁の小数を残し、最大 maxDigits まで表示。
// 例) 8 → "8.0" / 8.5 → "8.5" / 8.55 → "8.55" / 8.5555 → "8.556"
// 個人E スコアなど「ユーザが入力した有効数字をそのまま見たい」用途。
export function formatNatural(v: number | undefined, maxDigits = 3): string {
  if (typeof v !== 'number' || Number.isNaN(v)) return '';
  const s = v.toString();
  if (!s.includes('.')) return v.toFixed(1);
  const decLen = s.length - s.indexOf('.') - 1;
  if (decLen > maxDigits) return v.toFixed(maxDigits);
  return s;
}

function avg(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

// 四捨五入。浮動小数の誤差で 8.8725*1000 = 8872.4999… となり切り捨てられるのを防ぐため微小量を足す
// （得点は 0〜20 程度なので 1e-6 の補正は結果に影響しない）
export function roundN(x: number, n: number): number {
  const f = Math.pow(10, n);
  return Math.round(x * f + 1e-6) / f;
}

// 切り捨て。9.0 が 8.9999999… になって 8.999 と表示されるのを防ぐため、同じ微小量を足してから切り捨てる
function truncN(x: number, n: number): number {
  const f = Math.pow(10, n);
  return Math.floor(x * f + 1e-6) / f;
}
