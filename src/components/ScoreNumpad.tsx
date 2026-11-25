import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

interface Props {
  initial: number | undefined;
  label: string;
  defaultIntegerDigits?: 1 | 2;
  min?: number;
  max?: number;
  onChange: (value: number | undefined) => void;
  onClose: () => void;
}

const keys = ['7', '8', '9', '⌫', '4', '5', '6', 'クリア', '1', '2', '3', '10.0', '0', '閉じる'];

export default function ScoreNumpad({ initial, label, defaultIntegerDigits = 1, min = 0, max, onChange, onClose }: Props) {
  const [text, setText] = useState(() => {
    if (initial === undefined) return '';
    return Number.isInteger(initial) ? initial + '.' : String(initial);
  });
  const [integerDigits, setIntegerDigits] = useState(initial === undefined || max !== undefined ? defaultIntegerDigits : Math.min(2, Math.trunc(initial).toString().length));
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    el?.focus();
    return () => el?.close();
  }, []);

  const edit = (next: string) => {
    setText(next);
    const value = next === '' ? undefined : Number(next);
    if (value !== undefined && (value < min || (max !== undefined && value > max))) {
      setError(max === undefined ? `${min} 以上で入力してください` : `${min}〜${max} の範囲で入力してください`);
      return;
    }
    setError('');
    onChange(value);
  };

  const press = (key: string) => {
    switch (key) {
      case '閉じる':
        onClose();
        break;
      case 'クリア':
        edit('');
        break;
      case '⌫':
        edit(text.endsWith('.') ? text.slice(0, -2) : text.slice(0, -1));
        break;
      case '.':
        if (!text.includes('.')) edit((text || '0') + '.');
        break;
      case '10.0':
        edit(key);
        break;
      default:
        if (!text.includes('.')) {
          const digits = text + key;
          edit(digits.length >= integerDigits ? digits + '.' : digits);
        } else if (text.length - text.indexOf('.') <= 3) edit(text + key);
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
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => {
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
        <span className="text-xs text-slate-600 dark:text-slate-300">{max !== undefined ? `${min}〜${max}` : ''}</span>
        <output aria-label="入力値" className="font-mono text-3xl tabular-nums">{text || '―'}</output>
      </div>
      {max === undefined && (
        <div className="mb-3 flex items-center gap-1 text-sm" role="group" aria-label="整数部の桁数">
          <span className="mr-auto text-slate-600 dark:text-slate-300">整数部</span>
          {[1, 2].map(n => (
            <button key={n} aria-pressed={integerDigits === n}
              onClick={() => {
                setIntegerDigits(n);
                if (/^\d\.?$/.test(text)) {
                  const digit = text[0];
                  setText(n === 1 ? digit + '.' : digit);
                }
              }}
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
