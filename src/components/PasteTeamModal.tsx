import { useState } from 'react';
import type { SheetClip } from '../db/database';

interface Props {
  clip: SheetClip;
  teams: string[];
  onClose: () => void;
  onPaste: (teamName: string | undefined) => void;
}

const NONE = 'none';
const NEW = 'new';

/** 大会モードで新しいページに貼り付けるとき、入れる団体を選ぶ */
export default function PasteTeamModal({ clip, teams, onClose, onPaste }: Props) {
  const [choice, setChoice] = useState(NONE);
  const [newTeam, setNewTeam] = useState('');
  const options = [
    { value: NONE, label: '団体に入れない（個人）' },
    ...teams.map((team, i) => ({ value: String(i), label: team })),
    { value: NEW, label: '新しい団体' },
  ];
  const teamName = choice === NONE ? undefined : choice === NEW ? newTeam.trim() : teams[Number(choice)];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 overlay-inset" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="paste-team-title" onClick={e => e.stopPropagation()}
        className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-gray-800 dark:text-gray-100">
        <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-700">
          <h3 id="paste-team-title" className="text-lg font-bold text-primary dark:text-accent">入れる団体を選ぶ</h3>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{clip.label}を、新しいページに貼り付けます。</p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {options.map(({ value, label }) => (
            <label key={value} className="flex min-h-[44px] cursor-pointer items-center gap-3">
              <input type="radio" name="paste-team" checked={choice === value} onChange={() => setChoice(value)} className="h-5 w-5 accent-accent" />
              <span className="min-w-0 break-all font-bold">{label}</span>
            </label>
          ))}
          {choice === NEW && (
            <input autoFocus value={newTeam} onChange={e => setNewTeam(e.target.value)} aria-label="団体名" placeholder="例: A高校"
              className="min-h-[44px] w-full rounded-lg border border-gray-300 bg-white px-3 text-sm dark:border-gray-600 dark:bg-gray-700" />
          )}
        </div>
        <div className="flex gap-2 border-t border-gray-200 px-5 py-3 dark:border-gray-700">
          <button onClick={onClose} className="min-h-[44px] flex-1 rounded-xl bg-gray-100 text-sm font-bold text-gray-600 dark:bg-gray-700 dark:text-gray-300">キャンセル</button>
          <button onClick={() => onPaste(teamName)} disabled={teamName === ''}
            className="min-h-[44px] flex-1 rounded-xl bg-accent text-sm font-bold text-white disabled:opacity-50">貼り付け</button>
        </div>
      </div>
    </div>
  );
}
