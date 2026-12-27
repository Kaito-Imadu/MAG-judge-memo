import type { ReactNode } from 'react';
import { APPARATUS_LIST } from '../constants/apparatus';
import type { Apparatus } from '../types';

const navButtonClass = 'min-h-[44px] shrink-0 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-bold text-gray-700 ' +
  'dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200';

interface Props {
  title: string;
  caption: string;
  onBack: () => void;
  onHome: () => void;
  // 見出しの下に並べる、並べ替え・検索・選択などの操作
  controls: ReactNode;
  // 選択中に下へ出す操作
  footer: ReactNode;
  children: ReactNode;
}

/**
 * 用紙の一覧。採点画面を覆う独立した画面として出す（3モード共通）。
 * 採点画面は裏に残し、動いているストップウォッチと「元に戻す」の履歴を保つ。
 */
export default function SheetListScreen({ title, caption, onBack, onHome, controls, footer, children }: Props) {
  return (
    <section aria-label={title} className="absolute inset-0 z-50 flex flex-col bg-white dark:bg-gray-900"
      style={{ paddingBottom: 'var(--app-bottom-inset)' }}>
      <header className="shrink-0 space-y-2 border-b border-gray-200 bg-gray-100 px-3 pb-2 dark:border-gray-700 dark:bg-gray-800"
        style={{ paddingTop: 'max(var(--app-top-inset), 0.5rem)' }}>
        <div className="flex items-center gap-3">
          <button onClick={onBack} className={navButtonClass}>← 採点に戻る</button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-bold text-gray-800 dark:text-gray-100">{title}</h2>
            <p className="truncate text-xs text-gray-500 dark:text-gray-400">{caption}</p>
          </div>
          <button onClick={onHome} className={navButtonClass}>⌂ ホーム</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">{controls}</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
      {footer}
    </section>
  );
}

interface ToggleProps<T extends string> {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** 一覧の並べ替えなど、1つを選ぶボタンの並び */
export function ListToggle<T extends string>({ label, options, value, onChange, disabled }: ToggleProps<T>) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 overflow-hidden rounded-lg border border-gray-300 dark:border-gray-600">
      {options.map(option => (
        <button key={option.value} onClick={() => onChange(option.value)} disabled={disabled} aria-pressed={option.value === value}
          className={`min-h-[44px] min-w-[44px] px-2.5 text-xs font-bold disabled:opacity-50 ${
            option.value === value ? 'bg-accent text-white' : 'bg-white text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

const APPARATUS_OPTIONS = APPARATUS_LIST.map(a => ({ value: a.code, label: a.code }));

export const ApparatusToggle = (props: { value: Apparatus; onChange: (apparatus: Apparatus) => void; disabled?: boolean }) =>
  <ListToggle label="種目" options={APPARATUS_OPTIONS} {...props} />;
