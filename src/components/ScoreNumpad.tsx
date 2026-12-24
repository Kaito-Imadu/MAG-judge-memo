import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

export interface NumpadCell {
  key: string;
  label: string;
  value: string;   // 未入力は空文字
}

interface Props {
  // 入力中の欄。変わると、開いたまま新しい欄の値に切り替わる
  cellKey: string;
  // 入力中の欄の値をテンキー以外（ND の項目）から変えたときに増やす
  revision: number;
  // テンキーを閉じずに行き来できる欄。空なら表示しない
  cells: NumpadCell[];
  onSelectCell: (key: string) => void;
  initial: number | undefined;
  label: string;
  // 整数部2桁（10点台）を入力できるか。決定点のみ true。
  // true のとき先頭「1」は次のキーを待つ（「.」で 1.x、数字で 1x.）
  allowTwoDigitInteger?: boolean;
  min?: number;            // 範囲下限（含む）。デフォルト 0
  max?: number;            // 範囲上限（含む）
  // 押すたびに値を通知（自動保存）。complete は小数第1位まで入った合図
  onChange: (value: number | undefined, complete: boolean) => void;
  onClose: () => void;
  // テンキーの横に並べるもの（ND の項目）
  aside?: ReactNode;
}

// 最下段は「0」（2マス）・「.」・「閉じる」
const keys = ['7', '8', '9', '⌫', '4', '5', '6', 'クリア', '1', '2', '3', '10.0', '0', '.', '閉じる'];

// 入力中の文字列を正規化する（小数点を自動で付ける）。
// - 通常（D / ND / 加点 / E）: 整数部は1桁なので、最初の数字の直後に小数点を付ける（"8" → "8."、"1" → "1."）
// - 整数部2桁可（決定点）: 先頭 0・2〜9 は即 "X."（得点に 20 点台は無いので 9.5 を "95." にしない）。
//   先頭 1 だけは 1点台・10点台のどちらもあり得るので次のキーを待つ（"1" のまま → 「.」で "1."、数字で "1X."）
function normalize(text: string, allowTwoDigitInteger: boolean): string {
  if (text === '' || text.includes('.')) return text;
  if (!allowTwoDigitInteger || text[0] !== '1' || text.length >= 2) return text + '.';
  return text;
}

// 既存値の表示用文字列。浮動小数の誤差（0.30000000000000004 等）を小数3桁で丸める
function initialText(initial: number | undefined): string {
  if (initial === undefined) return '';
  const v = Number(initial.toFixed(3));
  return Number.isInteger(v) ? v + '.' : String(v);
}

// 数字テンキー: タップごとに親へ値を反映（保存）。OKボタンは無く、閉じる / 背景タップ / Esc / Enter で終了。
// 既存値がある状態で最初に数字を押すと、追記ではなく置き換えになる（8.5 → 「3」で 8.53 にしない）。
export default function ScoreNumpad({ cellKey, revision, cells, onSelectCell, initial, label, allowTwoDigitInteger = false, min = 0, max, onChange, onClose, aside }: Props) {
  const [text, setText] = useState(() => initialText(initial));
  // 既存値を表示したまま未編集か。true の間に数字・小数点を押すと置き換え
  const [pristine, setPristine] = useState(initial !== undefined);
  // 上限ありのセル（E: 0〜10）は整数部1桁（10 は「10.0」キー）
  const twoDigit = allowTwoDigitInteger && max === undefined;
  const [error, setError] = useState('');
  // 欄が変わったら入力中の内容を入れ替える。開き直すと背景がちらつくため、ダイアログは使い続ける
  const [shown, setShown] = useState({ cellKey, revision });
  if (shown.cellKey !== cellKey || shown.revision !== revision) {
    setShown({ cellKey, revision });
    setText(initialText(initial));
    setPristine(initial !== undefined);
    setError('');
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    let alive = true;
    // ネイティブに閉じられた場合（Esc 等）も親の状態を必ず閉じる。
    // StrictMode の再実行時は cleanup の close() 由来の close イベントが後から届くので、
    // 開き直した後（el.open === true）は無視する。
    const onNativeClose = () => { if (alive && !el.open) onCloseRef.current(); };
    el.addEventListener('close', onNativeClose);
    if (!el.open) el.showModal();
    el.focus();
    return () => {
      alive = false;
      el.removeEventListener('close', onNativeClose);
      if (el.open) el.close();
    };
  }, []);

  // 範囲外になる入力は受け付けない（表示と保存値を常に一致させる）
  const edit = (raw: string, typedDigit = false) => {
    const next = normalize(raw, twoDigit);
    const value = next === '' ? undefined : Number(next);
    if (value !== undefined && (!Number.isFinite(value) || value < min || (max !== undefined && value > max))) {
      setError(max === undefined ? `${min} 以上で入力してください` : `${min}〜${max} の範囲で入力してください`);
      return;
    }
    setError('');
    setPristine(false);
    setText(next);
    onChange(value, typedDigit && /\.\d$/.test(next));
  };

  const press = (key: string) => {
    // 未編集の既存値は、数字・小数点・10.0 で置き換える
    const base = pristine ? '' : text;
    switch (key) {
      case '閉じる':
        onClose();
        break;
      case 'クリア':
        edit('');
        break;
      case '⌫': {
        // 末尾の小数点を消したとき、それが自動挿入されたもの（"8." / "13."）なら直前の整数桁もまとめて消す。
        // 決定点で自分で打った "1." は "1" に戻す（再び次のキー待ち）
        let t = text.slice(0, -1);
        if (text.endsWith('.') && normalize(t, twoDigit) !== t) t = t.slice(0, -1);
        edit(t);
        break;
      }
      case '.':
        if (!base.includes('.')) edit((base || '0') + '.');
        break;
      case '10.0':
        edit(key, true);
        break;
      default:
        if (!base.includes('.')) edit(base + key, true);
        else if (base.length - base.indexOf('.') <= 3) edit(base + key, true);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;
    if (/^\d$/.test(key)) press(key);
    else if (key === '.') press('.');
    else if (key === 'Backspace') press('⌫');
    else if (key === 'Delete') press('クリア');
    else if (key === 'Enter') onClose();
    else return;
    event.preventDefault();
  };

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="numpad-label"
      onKeyDown={onKeyDown}
      onClick={event => {
        // 背景（::backdrop）タップのみ閉じる。ダイアログ内余白のタップは閉じない
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}
      className={`score-pad m-auto ${aside ? 'w-[41rem]' : 'w-96'} max-w-[94vw] max-h-[94dvh] overflow-y-auto rounded-2xl bg-white p-4 text-slate-900 shadow-2xl dark:bg-slate-800 dark:text-white`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="numpad-label" className="font-bold">{label}</h2>
        <button onClick={onClose} aria-label="テンキーを閉じる" className="h-11 w-11 rounded-xl text-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700">×</button>
      </div>
      <div className="flex gap-4 max-sm:flex-col">
        <div className="min-w-0 flex-1">
          {cells.length > 0 && (
            <div className="mb-3 flex gap-1" role="group" aria-label="入力する欄">
              {cells.map(cell => (
                <button key={cell.key} onClick={() => onSelectCell(cell.key)}
                  aria-current={cell.key === cellKey ? 'true' : undefined}
                  className="score-pad-cell">
                  <span className="text-[11px] font-bold leading-none">{cell.label}</span>
                  <span className="font-mono text-sm font-semibold leading-none tabular-nums">{cell.value || '―'}</span>
                </button>
              ))}
            </div>
          )}
          <div className="mb-3 flex min-h-16 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white">
            <span className="text-xs text-slate-600 dark:text-slate-300">
              {max !== undefined ? `${min}〜${max}` : ''}
              {pristine && text !== '' && <span className="block">入力で置き換え</span>}
              {twoDigit && !pristine && text === '1' && <span className="block">「.」で1点台 / 数字で10点台</span>}
            </span>
            <output aria-label="入力値" className={`font-mono text-3xl tabular-nums ${pristine ? 'text-slate-400 dark:text-slate-500' : ''}`}>{text || '―'}</output>
          </div>
          {error && <div role="alert" className="mb-2 text-xs text-danger">{error}</div>}
          <div className="grid grid-cols-4 gap-2">
            {keys.map(key => (
              <button
                key={key}
                aria-label={key === '⌫' ? '1文字削除' : key === '.' ? '小数点' : undefined}
                onClick={() => press(key)}
                className={`score-pad-key ${key === '0' ? 'col-span-2' : ''} ${key === '.' ? 'text-2xl' : ''} ${key === '閉じる' ? 'score-pad-done' : ''}`}
              >{key}</button>
            ))}
          </div>
        </div>
        {aside && <div className="sm:w-64 sm:shrink-0">{aside}</div>}
      </div>
    </dialog>
  );
}
