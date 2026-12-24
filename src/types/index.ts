// 種目
export type Apparatus = 'FX' | 'PH' | 'SR' | 'VT' | 'PB' | 'HB';

// デジタルスコア（D, E1..EN, ND, 加点, E決定/決定点の手動上書き）
export interface DigitalScores {
  d?: number;                    // Dスコア（手入力）
  e: (number | undefined)[];     // E1..EN（length=eJudgeCount、最大5）
  nd?: number;                   // ND の合計（手入力、または項目の合計）
  ndItems?: Record<string, number>; // 選んだ ND 項目（NDOption.key → 回数）。手入力したら消す
  bonus: boolean;                // 加点フラグ（true なら bonusValue、なければ +0.1 を加算）
  bonusValue?: number;           // 加点値。未指定なら +0.1。bonus=false のときは無視。
  eFinalManual?: number;         // E決定の手動上書き（未指定なら e から自動計算）
  finalManual?: number;          // 決定点の手動上書き（未指定なら自動計算）
}

// 審判モード
export type JudgeMode = 'D_JUDGE' | 'E_JUDGE';

// 減点区分
export type DeductionType = 'SMALL' | 'MEDIUM' | 'LARGE' | 'FALL';

export const DEDUCTION_VALUES: Record<DeductionType, number> = {
  SMALL: 0.1,
  MEDIUM: 0.3,
  LARGE: 0.5,
  FALL: 1.0,
};

// 選手
export interface Gymnast {
  id: string;
  name: string;
  team: string;
  bib?: string;
  createdAt: Date;
}

// E審判 減点項目
export interface Deduction {
  skillIndex: number;
  type: DeductionType;
  value: number;
  note?: string;
}

// ND項目
export type NDType = 'LINE' | 'TIME' | 'COMPOSITION';

export interface NDItem {
  type: NDType;
  value: number;
  detail?: string;
}

// ND定義（種目ごと）
export interface NDDefinition {
  apparatus: Apparatus;
  type: NDType;
  label: string;
}

// 採点レコード
export interface JudgingRecord {
  id: string;
  gymnastId: string;
  apparatus: Apparatus;
  judgeMode: JudgeMode;

  // Dスコア関連
  dScore?: number;
  skills?: string[];

  // Eスコア関連
  eDeductions: Deduction[];
  eScore?: number;

  // ND
  ndItems: NDItem[];
  ndTotal: number;

  // 最終
  finalScore?: number;

  // メモ
  canvasData?: string;
  memo?: string;

  // メタ
  competition?: string;
  date: Date;
  updatedAt: Date;
}
