import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

interface Props {
  initial: number | undefined;
  label: string;
  defaultIntegerDigits?: 1 | 2;
  min?: number;            // 範囲下限（含む）。デフォルト 0
  max?: number;            // 範囲上限（含む）
  onChange: (value: number | undefined) => void;  // 押すたびに値を通知（自動保存）
  onClose: () => void;
}

const keys = ['7', '8', '9', '⌫', '4', '5', '6', 'クリア', '1', '2', '3', '10.0', '0', '閉じる'];

// 入力中の文字列を正規化する。
// - 小数点なしで整数部が指定桁に達したら自動で小数点を付ける（"8" → "8."）
// - 先頭が 0 の整数部はあり得ないので即 "0." にする（ND 0.3 / 加点 0.1 などを 2桁モードでも入力可能に）
// - 2桁モードで先頭が 2〜9 なら 1桁確定（体操の得点で整数部 20 以上は無いため。9.5 を "95." にしない）
function normalize(text: string, integerDigits: number): string {
  if (text === '' || text.includes('.')) return text;
  if (text.length >= integerDigits || text[0] === '0' || (integerDigits === 2 && text[0] !== '1')) return text + '.';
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
export default function ScoreNumpad({ initial, label, defaultIntegerDigits = 1, min = 0, max, onChange, onClose }: Props) {
  const [text, setText] = useState(() => initialText(initial));
  // 既存値を表示したまま未編集か。true の間に数字を押すと置き換え
  const [pristine, setPristine] = useState(initial !== undefined);
  // 整数部の桁数。上限ありのセル（E: 0〜10）は常に1桁（10 は「10.0」キー）。
  // 既存値から推定はしない（9.5 の決定点を開いて 13.9 を打つと 1.39 になるため）。整数部2桁の既存値のみ2桁
  const [integerDigits, setIntegerDigits] = useState<1 | 2>(() =>
    max === undefined && initial !== undefined && Math.trunc(initial) >= 10 ? 2 : defaultIntegerDigits);
  // ユーザーが整数部の桁数を明示的に切り替えたか（未操作なら空にした時点で既定値へ戻す）
  const [digitsTouched, setDigitsTouched] = useState(false);
  const [error, setError] = useState('');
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
  const edit = (raw: string, digits: 1 | 2 = integerDigits) => {
    let nextDigits = digits;
    if (raw === '' && !digitsTouched) nextDigits = defaultIntegerDigits;
    const next = normalize(raw, nextDigits);
    const value = next === '' ? undefined : Number(next);
    if (value !== undefined && (!Number.isFinite(value) || value < min || (max !== undefined && value > max))) {
      setError(max === undefined ? `${min} 以上で入力してください` : `${min}〜${max} の範囲で入力してください`);
      return;
    }
    setError('');
    setPristine(false);
    setIntegerDigits(nextDigits);
    setText(next);
    onChange(value);
  };

  const press = (key: string) => {
    // 未編集の既存値は、数字・小数点・10.0 で置き換える（桁数も未操作なら既定値から）
    const base = pristine ? '' : text;
    const digits = pristine && !digitsTouched ? defaultIntegerDigits : integerDigits;
    switch (key) {
      case '閉じる':
        onClose();
        break;
      case 'クリア':
        edit('');
        break;
      case '⌫':
        // "8." のように自動挿入した小数点は直前の整数桁とまとめて消す
        edit(text.endsWith('.') ? text.slice(0, -2) : text.slice(0, -1));
        break;
      case '.':
        if (!base.includes('.')) edit((base || '0') + '.', digits);
        break;
      case '10.0':
        edit(key, digits);
        break;
      default:
        if (!base.includes('.')) edit(base + key, digits);
        else if (base.length - base.indexOf('.') <= 3) edit(base + key, digits);
    }
  };

  const toggleDigits = (n: 1 | 2) => {
    setDigitsTouched(true);
    // 整数1桁だけ入力済み（"9" / "9."）なら新しい桁数で解釈し直す
    if (/^\d\.?$/.test(text)) edit(text[0], n);
    else setIntegerDigits(n);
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
      className="score-pad m-auto w-80 max-w-[94vw] max-h-[94dvh] overflow-y-auto rounded-2xl bg-white p-4 text-slate-900 shadow-2xl dark:bg-slate-800 dark:text-white"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="numpad-label" className="font-bold">{label}</h2>
        <button onClick={onClose} aria-label="テンキーを閉じる" className="h-11 w-11 rounded-xl text-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700">×</button>
      </div>
      <div className="mb-3 flex min-h-16 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white">
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {max !== undefined ? `${min}〜${max}` : ''}
          {pristine && text !== '' && <span className="block">入力で置き換え</span>}
        </span>
        <output aria-label="入力値" className={`font-mono text-3xl tabular-nums ${pristine ? 'text-slate-400 dark:text-slate-500' : ''}`}>{text || '―'}</output>
      </div>
      {max === undefined && (
        <div className="mb-3 flex items-center gap-1 text-sm" role="group" aria-label="整数部の桁数">
          <span className="mr-auto text-slate-600 dark:text-slate-300">整数部</span>
          {([1, 2] as const).map(n => (
            <button key={n} aria-pressed={integerDigits === n}
              onClick={() => toggleDigits(n)}
              className="min-h-11 rounded-lg border border-slate-300 px-3 aria-pressed:border-teal-700 aria-pressed:bg-teal-700 aria-pressed:text-white">
              {n}桁
            </button>
          ))}
        </div>
      )}
      {error && <div role="alert" className="mb-2 text-xs text-danger">{error}</div>}
      <div className="grid grid-cols-4 gap-2">
        {keys.map(key => (
          <button
            key={key}
            aria-label={key === '⌫' ? '1文字削除' : undefined}
            onClick={() => press(key)}
            className={`score-pad-key ${key === '0' ? 'col-span-3' : ''} ${key === '閉じる' ? 'score-pad-done' : ''}`}
          >{key}</button>
        ))}
      </div>
    </dialog>
  );
}
