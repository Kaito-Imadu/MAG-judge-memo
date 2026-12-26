import { useState } from 'react';
import { exportBackup, findExisting, readBackup, restoreBackup, type Backup } from '../utils/backup';
import { blockedByOtherPane } from '../utils/splitView';

const buttonClass = 'min-h-11 grow basis-0 rounded-lg border border-slate-300 px-3 text-sm font-bold text-slate-700 ' +
  'hover:border-accent hover:text-accent disabled:opacity-40 dark:border-slate-600 dark:text-gray-200';

// 設定の一番下にあるので、選択肢が出たら見える位置まで送る
const showChoices = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

export default function BackupSettings() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<{ backup: Backup; existing: number } | null>(null);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      setMessage(error instanceof Error && error.message ? error.message : 'うまくいきませんでした。もう一度お試しください。');
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => run(async () => {
    if (await exportBackup() === 0) setMessage('まだセッションがありません。');
  });

  const handleFile = (file: File) => run(async () => {
    const backup = await readBackup(file);
    setPending({ backup, existing: (await findExisting(backup)).size });
  });

  const handleRestore = (replace: boolean) => run(async () => {
    if (!pending) return;
    if (replace && pending.backup.sessions.some(session => blockedByOtherPane(session.id))) return;
    const count = await restoreBackup(pending.backup, replace);
    setPending(null);
    setMessage(`${count} 件のセッションを読み込みました。`);
  });

  const total = pending?.backup.sessions.length ?? 0;
  const added = total - (pending?.existing ?? 0);

  return (
    <section aria-labelledby="backup-title">
      <h3 id="backup-title" className="text-sm font-bold text-gray-700 dark:text-gray-200">記録のバックアップ</h3>
      <p className="mt-1 mb-2 text-xs text-gray-500 dark:text-gray-400">
        記録はこの端末の中だけにあります。すべてのセッションを1つのファイルに書き出し、別の端末でも読み込めます。
      </p>
      {pending ? (
        <div ref={showChoices} className="rounded-lg bg-slate-100 p-3 dark:bg-slate-700">
          <p className="mb-2 text-sm">
            {total} 件のセッションが入っています。
            {pending.existing > 0 && `うち ${pending.existing} 件は、この端末にもあります。`}
          </p>
          <div className="flex flex-col gap-2">
            {added > 0 && (
              <button className={buttonClass} disabled={busy} onClick={() => void handleRestore(false)}>
                {pending.existing > 0 ? `無いものだけ追加（${added}件）` : '読み込む'}
              </button>
            )}
            {pending.existing > 0 && (
              <button className={`${buttonClass} !text-danger`} disabled={busy} onClick={() => {
                if (window.confirm(`この端末にある ${pending.existing} 件を、バックアップの内容に置き換えます。バックアップの後に書いた分は消えます。`)) void handleRestore(true);
              }}>
                {`すべて読み込む（${pending.existing}件は置き換え）`}
              </button>
            )}
            <button className={buttonClass} disabled={busy} onClick={() => setPending(null)}>やめる</button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button className={buttonClass} disabled={busy} onClick={() => void handleExport()}>書き出す</button>
          <label className={`${buttonClass} flex cursor-pointer items-center justify-center focus-within:outline-3 focus-within:outline-accent`}>
            読み込む
            <input type="file" accept=".json,application/json" className="sr-only" disabled={busy}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void handleFile(file);
              }} />
          </label>
        </div>
      )}
      <p role="status" className="mt-2 text-xs font-bold text-slate-600 empty:hidden dark:text-slate-300">{message}</p>
    </section>
  );
}
