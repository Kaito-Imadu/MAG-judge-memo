import type { SheetClip } from '../db/database';
import type { SelectionMark, useSheetSelection } from '../hooks/useSheetSelection';

const buttonClass = 'min-h-[44px] shrink-0 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-bold text-gray-700 ' +
  'disabled:opacity-40 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200';

/** サムネイルに重ねる選択の印 */
export function SelectMark({ mark }: { mark: SelectionMark | undefined }) {
  if (!mark) return null;
  if (mark === 'disabled') return <span className="absolute inset-0 rounded bg-white/70 dark:bg-gray-800/70" />;
  return (
    <span className={`absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full border-2 text-lg font-bold shadow ${
      mark === 'on' ? 'border-accent bg-accent text-white' : 'border-gray-400 bg-white text-transparent'}`}>✓</span>
  );
}

interface HeaderProps {
  selection: ReturnType<typeof useSheetSelection>;
  clip: SheetClip | undefined;
  canSelect: boolean;
  onPaste: () => void;
}

/** 一覧の見出しに置く「選択」と「貼り付け」 */
export function SelectionHeaderButtons({ selection, clip, canSelect, onPaste }: HeaderProps) {
  // 解除も「選択」と同じ場所に出す
  if (selection.selecting) {
    return <button onClick={selection.stop} className="min-h-[44px] shrink-0 whitespace-nowrap rounded-lg bg-accent px-3 text-sm font-bold text-white">✓ 選択を解除</button>;
  }
  return (
    <>
      <button onClick={selection.start} disabled={!canSelect} className={buttonClass}>選択</button>
      {clip && (
        <button onClick={onPaste} title={`${clip.label}を貼り付け`} className={buttonClass}>貼り付け（{clip.items.length}枚）</button>
      )}
    </>
  );
}

interface BarProps {
  selection: ReturnType<typeof useSheetSelection>;
  visibleIds: string[];
  onCopy: () => void;
  onCut: () => void;
}

/** 選択中に一覧の下へ出す操作 */
export function SelectionBar({ selection, visibleIds, onCopy, onCut }: BarProps) {
  if (!selection.selecting) return null;
  const all = visibleIds.length > 0 && visibleIds.every(selection.has);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-700 dark:bg-gray-900">
      <span role="status" className="text-sm font-bold text-gray-700 dark:text-gray-200">{selection.count}枚を選択中</span>
      <button onClick={() => selection.toggleAll(visibleIds)} disabled={visibleIds.length === 0} className={buttonClass}>
        {all ? 'すべて外す' : 'すべて選択'}
      </button>
      <div className="ml-auto flex gap-2">
        <button onClick={onCopy} disabled={selection.count === 0} className={buttonClass}>コピー</button>
        <button onClick={onCut} disabled={selection.count === 0} className={buttonClass}>切り取り</button>
      </div>
    </div>
  );
}
