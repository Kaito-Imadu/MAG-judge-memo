import type { Apparatus, NDDefinition } from '../types';

// E審判の減点ボタン定義
export const E_DEDUCTION_BUTTONS = [
  { type: 'SMALL' as const, label: '-0.1', value: 0.1 },
  { type: 'MEDIUM' as const, label: '-0.3', value: 0.3 },
  { type: 'LARGE' as const, label: '-0.5', value: 0.5 },
  { type: 'FALL' as const, label: '-1.0', value: 1.0 },
];

// NDチェックリスト（見逃し防止用）
const ND_CHECKLIST: NDDefinition[] = [
  // ゆか 8項目
  { apparatus: 'FX', type: 'LINE', label: 'ライン' },
  { apparatus: 'FX', type: 'TIME', label: 'タイム' },
  { apparatus: 'FX', type: 'COMPOSITION', label: '片足平均立ち技 / ジャンプ / リープ' },
  { apparatus: 'FX', type: 'COMPOSITION', label: 'グループIから開始' },
  { apparatus: 'FX', type: 'COMPOSITION', label: 'コーナー動きすべて異なる' },
  { apparatus: 'FX', type: 'COMPOSITION', label: '終末技 2回宙 / 3回宙' },
  { apparatus: 'FX', type: 'COMPOSITION', label: '対角線3回' },
  { apparatus: 'FX', type: 'COMPOSITION', label: 'すべてのコーナー使用' },
  // つり輪 1項目
  { apparatus: 'SR', type: 'COMPOSITION', label: '振動から倒立静止技' },
  // 跳馬 1項目
  { apparatus: 'VT', type: 'LINE', label: 'ライン減点' },
];

// スコア入力で選べる ND の項目と値（採点規則 2025-2028 第10.3条・第13.3条、男子体操競技情報33号）
export interface NDOption {
  key: string;
  label: string;
  value: number;
}

export interface NDRule {
  label: string;
  options: NDOption[];   // 程度によって値が変わるものは複数
  repeatable?: boolean;  // 起きた回数だけ引く。それ以外は 1 つの演技で 1 回だけ
}

const ND_RULES: Partial<Record<Apparatus, NDRule[]>> = {
  FX: [
    { label: 'ライン', repeatable: true, options: [
      { key: 'line-small', label: '片足・片手', value: 0.1 },
      { key: 'line-medium', label: '両足・直接外', value: 0.3 },
    ] },
    { label: 'タイム（70秒超）', options: [
      { key: 'time-small', label: '2秒まで', value: 0.1 },
      { key: 'time-medium', label: '5秒まで', value: 0.3 },
      { key: 'time-large', label: '5秒超', value: 0.5 },
    ] },
    { label: 'グループⅠの技から開始', options: [{ key: 'start', label: '', value: 0.3 }] },
    { label: '使っていないコーナー', options: [{ key: 'corner-unused', label: '', value: 0.3 }] },
    { label: 'コーナーで同じ動き', options: [{ key: 'corner-repeat', label: '', value: 0.3 }] },
    { label: '同じ対角線を3回連続', options: [{ key: 'diagonal', label: '', value: 0.3 }] },
    { label: '片足平均立ち・ジャンプ技なし', options: [{ key: 'balance', label: '', value: 0.3 }] },
    { label: '終末技が2回宙返りでない', options: [{ key: 'dismount', label: '', value: 0.3 }] },
  ],
  SR: [
    { label: '振動倒立技なし', options: [{ key: 'swing-handstand', label: '', value: 0.3 }] },
  ],
  VT: [
    { label: 'ライン', options: [
      { key: 'line-small', label: '片足・片手', value: 0.1 },
      { key: 'line-medium', label: '両足・直接外', value: 0.3 },
    ] },
    { label: '助走が25mを超える', options: [{ key: 'run-length', label: '', value: 0.5 }] },
    { label: '助走のやり直し', options: [{ key: 'run-again', label: '', value: 1.0 }] },
  ],
};

export function getNDRules(apparatus: Apparatus | undefined): NDRule[] {
  return (apparatus && ND_RULES[apparatus]) ?? [];
}

export function getNDChecklist(apparatus: Apparatus): NDDefinition[] {
  return ND_CHECKLIST.filter((nd) => nd.apparatus === apparatus);
}

// ゆかのコーナー・トランジション・バリエーション（見逃し防止用）
export interface CTVItem {
  id: number;
  label: string;
}

export const FX_CTV_CHECKLIST: CTVItem[] = [
  { id: 1, label: 'Steps' },
  { id: 2, label: 'Steps w/spins' },
  { id: 3, label: 'Scissor kick' },
  { id: 4, label: 'Cartwheel' },
  { id: 5, label: 'Split jump' },
  { id: 6, label: 'Handstand' },
  { id: 7, label: 'Stag Leap (bent)' },
  { id: 8, label: 'Stag Leap (bent w/turn)' },
  { id: 9, label: 'Stag Leap (straight w/turn)' },
  { id: 10, label: 'Kneeling' },
  { id: 11, label: 'Front support' },
];
