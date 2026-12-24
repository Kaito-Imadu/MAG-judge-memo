import { useEffect, useState } from 'react';
import { loadJudgeSettings, saveJudgeSettings } from '../utils/settings';
import type { JudgeSettings } from '../utils/settings';
import BackupSettings from './BackupSettings';
import { chooseAppearance, readAppearance } from '../utils/appearance';

interface Props {
  onClose: () => void;
}

function SettingSwitch({ label, description, checked, onChange }: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm font-bold text-gray-700 dark:text-gray-200">{label}</div>
        <div className="text-xs text-gray-500 mt-1">{description}</div>
      </div>
      <button type="button" role="switch" aria-checked={checked} aria-label={label}
        onClick={() => onChange(!checked)}
        className="flex h-11 w-16 shrink-0 items-center"
      >
        <span className={`h-9 w-full rounded-full p-1 transition-colors ${checked ? 'bg-accent' : 'bg-gray-300 dark:bg-gray-600'}`}>
          <span className={`block h-7 w-7 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-7' : 'translate-x-0'}`} />
        </span>
      </button>
    </div>
  );
}

export default function SettingsModal({ onClose }: Props) {
  const [settings, setSettings] = useState<JudgeSettings>(() => loadJudgeSettings());
  const [appearance, setAppearance] = useState(readAppearance);

  // Escape キーでも閉じる（背景タップと同じ扱い）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const update = (patch: Partial<JudgeSettings>) => {
    setSettings(prev => saveJudgeSettings({ ...prev, ...patch }));
  };

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 overlay-inset"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="設定"
        className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-xl w-full max-w-md max-h-full overflow-y-auto overscroll-contain"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold text-gray-800 dark:text-gray-100">設定</h2>
          <button
            onClick={onClose}
            className="w-11 h-11 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"
            aria-label="設定を閉じる"
          >
            ×
          </button>
        </div>

        <div className="space-y-6">
          <fieldset>
            <legend className="mb-2 text-sm font-bold text-gray-700 dark:text-gray-200">画面の配色</legend>
            <div className="flex gap-2">
              {(['white', 'system'] as const).map(value => (
                <button type="button" key={value} aria-pressed={appearance === value}
                  onClick={() => { chooseAppearance(value); setAppearance(value); }}
                  className="min-h-11 flex-1 rounded-lg border border-slate-300 text-sm font-bold text-slate-700 aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-white dark:border-slate-600 dark:text-gray-200">
                  {value === 'white' ? '白' : '端末に合わせる'}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-bold text-gray-700 dark:text-gray-200">文字の太さ</span>
              <span className="text-sm font-mono text-gray-500">{settings.penWidth.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min="0.5"
              max="6"
              step="0.5"
              value={settings.penWidth}
              onChange={e => update({ penWidth: parseFloat(e.target.value) })}
              className="w-full accent-accent"
            />
          </label>

          <SettingSwitch label="点数を入れたら次の欄へ進む"
            description="E と D を小数第1位まで入れると、テンキーを開いたまま次の空欄に移ります。"
            checked={settings.autoAdvanceScore}
            onChange={autoAdvanceScore => update({ autoAdvanceScore })} />

          <SettingSwitch label="横線を最初から入れる"
            description="新しい採点用紙を開いた時に1本追加します。"
            checked={settings.autoHorizontalLine}
            onChange={autoHorizontalLine => update({ autoHorizontalLine })} />

          <label className="block">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-bold text-gray-700 dark:text-gray-200">横線の長さ</span>
              <span className="text-sm font-mono text-gray-500">
                {Math.round(settings.horizontalLineLengthRatio * 100)}%
              </span>
            </div>
            <input
              type="range"
              min="0.5"
              max="1"
              step="0.05"
              value={settings.horizontalLineLengthRatio}
              onChange={e => update({ horizontalLineLengthRatio: parseFloat(e.target.value) })}
              className="w-full accent-accent"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between mb-2">
              <div>
                <div className="text-sm font-bold text-gray-700 dark:text-gray-200">上端の余白</div>
                <div className="text-xs text-gray-500 mt-1">
                  iPadのステータスバー下に出るモヤ（ぼかし）にツールバーが隠れる場合、大きくして避けます。
                </div>
              </div>
              <span className="text-sm font-mono text-gray-500 shrink-0 ml-3">{settings.topInsetExtra}px</span>
            </div>
            <input
              type="range"
              min="0"
              max="64"
              step="4"
              value={settings.topInsetExtra}
              onChange={e => update({ topInsetExtra: parseInt(e.target.value, 10) })}
              className="w-full accent-accent"
            />
          </label>

          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <div className="text-sm font-bold text-gray-700 dark:text-gray-200">ゆかの初期横線</div>
                <div className="text-xs text-gray-500 mt-1">「最初から入れる」がONの時、ゆかでは何本入れるか。</div>
              </div>
            </div>
            <div className="flex gap-2">
              {[1, 2].map(n => (
                <button
                  key={n}
                  onClick={() => update({ fxDefaultHorizontalLines: n })}
                  disabled={!settings.autoHorizontalLine}
                  aria-pressed={settings.fxDefaultHorizontalLines === n}
                  className={`flex-1 py-2.5 min-h-[44px] rounded-lg text-sm font-bold transition-colors ${
                    settings.fxDefaultHorizontalLines === n
                      ? 'bg-accent text-white'
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                  } disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  {n}本
                </button>
              ))}
            </div>
          </div>

          <BackupSettings />
        </div>

        <button
          onClick={onClose}
          className="mt-6 w-full py-2.5 min-h-[44px] rounded-lg bg-primary text-white font-bold"
        >
          閉じる
        </button>
      </div>
    </div>
  );
}
