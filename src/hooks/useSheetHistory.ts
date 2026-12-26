import { useEffect, useState } from 'react';

interface Visits { stack: string[]; at: number }

const MAX_VISITS = 50;
// 試技会では選手の画面を挟んでも戻れるよう、アプリを開いている間は覚えておく
const kept = new Map<string, Visits>();

// 直前や直後に見た用紙へ移ったときは、履歴を増やさずその位置へ動く（2枚を行き来しても積み上がらない）
function visit(visits: Visits, current: string, isValid: (sheet: string) => boolean): Visits {
  let { stack, at } = visits;
  if (!stack.every(isValid)) {
    at = stack.slice(0, at + 1).filter(isValid).length - 1;
    stack = stack.filter(isValid);
  }
  if (stack[at] === current) return stack === visits.stack ? visits : { stack, at };
  if (stack[at - 1] === current) return { stack, at: at - 1 };
  if (stack[at + 1] === current) return { stack, at: at + 1 };
  const next = [...stack.slice(0, at + 1), current].slice(-MAX_VISITS);
  return { stack: next, at: next.length - 1 };
}

interface Options {
  // 変わると履歴を捨てる（ページ番号を振り直したときなど）
  resetKey: string | number;
  // 画面を離れても履歴を残すときの名前
  keepAs?: string;
  // もう開けない用紙（消した選手など）を除く
  isValid?: (sheet: string) => boolean;
}

const always = () => true;

/** 見た用紙の履歴。current は用紙を表す文字列で、読み込み前は null */
export function useSheetHistory(current: string | null, { resetKey, keepAs, isValid = always }: Options) {
  const [state, setState] = useState(() => ({
    resetKey, visits: (keepAs !== undefined && kept.get(keepAs)) || { stack: [], at: -1 },
  }));
  let { visits } = state;
  if (state.resetKey !== resetKey) visits = { stack: [], at: -1 };
  if (current !== null) visits = visit(visits, current, isValid);
  if (visits !== state.visits || state.resetKey !== resetKey) setState({ resetKey, visits });

  useEffect(() => {
    if (keepAs !== undefined) kept.set(keepAs, visits);
  }, [keepAs, visits]);

  return { previous: visits.stack[visits.at - 1], next: visits.stack[visits.at + 1] };
}
