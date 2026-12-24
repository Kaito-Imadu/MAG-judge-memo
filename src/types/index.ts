// 種目
export type Apparatus = 'FX' | 'PH' | 'SR' | 'VT' | 'PB' | 'HB';

// デジタルスコア（D, E1..EN, ND, 加点, E決定/決定点の手動上書き）
export interface DigitalScores {
  d?: number;                    // Dスコア（手入力）
  e: (number | undefined)[];     // E1..EN（length=eJudgeCount、最大6）
  nd?: number;                   // ND の合計（手入力、または項目の合計）
  ndItems?: Record<string, number>; // 選んだ ND 項目（NDOption.key → 回数）。手入力したら消す
  bonus: boolean;                // 加点フラグ（true なら bonusValue、なければ +0.1 を加算）
  bonusValue?: number;           // 加点値。未指定なら +0.1。bonus=false のときは無視。
  eFinalManual?: number;         // E決定の手動上書き（未指定なら e から自動計算）
  finalManual?: number;          // 決定点の手動上書き（未指定なら自動計算）
}

// ND の種類
export type NDType = 'LINE' | 'TIME' | 'COMPOSITION';

// ND定義（種目ごと）
export interface NDDefinition {
  apparatus: Apparatus;
  type: NDType;
  label: string;
}
