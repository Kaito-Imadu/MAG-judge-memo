import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { db } from '../db/database';
import type { Session } from '../db/database';
import type { Apparatus } from '../types';
import { APPARATUS_LIST, APPARATUS_MAP } from '../constants/apparatus';
import SettingsModal from '../components/SettingsModal';
import { version } from '../../package.json';
import { useThemeColor } from '../hooks/useThemeColor';
import { applyAppUpdate, checkForUpdate, useAppUpdateReady, useUpdateCheck, type UpdateStatus } from '../utils/appUpdate';
import { discardClip, readClip } from '../utils/sheetClipboard';
import { markVersionSeen, unseenNotes } from '../utils/releaseNotes';
import { requestPersistence } from '../utils/backup';
import { blockedByOtherPane, closePane, isPane, reportPaneHome, setSplitOpen } from '../utils/splitView';
import './EntryPage.css';

type Mode = Session['mode'];

const MODES: { mode: Mode; label: string; description: string }[] = [
  { mode: 'trial', label: '試技会', description: '選手ごとに6種目を記録' },
  { mode: 'competition', label: '大会', description: '1種目で選手を連続採点' },
  { mode: 'individual', label: '個別', description: '種目を切り替えて自由に記録' },
];

const MODE_NAMES = { trial: '試技会', competition: '大会', individual: '個別' };
const UPDATE_DELAY_MS = 1000;
const LAST_SESSION_KEY = 'mag.last-opened-session';

const UPDATE_TEXT: Record<UpdateStatus, string> = {
  unknown: '',
  checking: '更新を確認しています…',
  latest: '最新の版です',
  updating: '新しい版に切り替えます…',
  offline: 'オフラインのため更新を確認できません',
  failed: '更新を確認できませんでした',
};

function sessionDetails(session: Session) {
  const apparatus = session.apparatus ? APPARATUS_MAP[session.apparatus] : undefined;
  const panel = session.judgeMode === 'D' ? 'D審判'
    : `${session.judgeMode}審判（${session.eJudgeCount ? `E${session.eJudgeCount}人` : 'E決定のみ'}）`;
  return [MODE_NAMES[session.mode], apparatus?.name, panel, new Date(session.date).toLocaleDateString('ja-JP')]
    .filter(Boolean).join(' / ');
}

function rememberSession(id: string) {
  void requestPersistence();
  try {
    localStorage.setItem(LAST_SESSION_KEY, id);
  } catch { /* Storage may be unavailable in private browsing. */ }
}

export default function EntryPage() {
  const navigate = useNavigate();
  useThemeColor('home');
  const sessions = useLiveQuery(() => db.sessions.orderBy('date').reverse().toArray(), []);
  const clip = useLiveQuery(readClip);
  const [lastSessionId] = useState(() => {
    try { return localStorage.getItem(LAST_SESSION_KEY); } catch { return null; }
  });
  const [showModal, setShowModal] = useState<Mode | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [sessionName, setSessionName] = useState('');
  const [judgeMode, setJudgeMode] = useState<Session['judgeMode']>('E');
  const [eJudgeCount, setEJudgeCount] = useState(4);
  const [selectedApparatus, setSelectedApparatus] = useState<Apparatus>('FX');
  const [teamTopN, setTeamTopN] = useState(3); // 0 は団体なし
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [filter, setFilter] = useState<Mode | 'all'>('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!showModal) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [showModal]);

  // 新しい版は、入力途中のものが無いホーム画面でだけ自動で切り替える
  const updateReady = useAppUpdateReady();
  const updateCheck = useUpdateCheck();
  const idle = !showModal && !showSettings && !editingId && !search && !creating;
  useEffect(() => {
    if (!updateReady || !idle) return;
    // 採点画面から戻った直後の保存が終わるのを待つ
    const timer = window.setTimeout(applyAppUpdate, UPDATE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [updateReady, idle]);

  useEffect(() => {
    if (!isPane || !idle) return;
    reportPaneHome(true);
    return () => reportPaneHome(false);
  }, [idle]);

  const openCreate = (mode: Mode) => {
    // 「なし」を選べるのは個別モードだけ
    if (mode !== 'individual' && eJudgeCount === 0) setEJudgeCount(4);
    setShowModal(mode);
  };

  const createSession = async () => {
    if (!showModal || creating) return;
    setCreating(true);
    try {
      const session: Session = {
        id: crypto.randomUUID(),
        name: sessionName.trim() || (showModal === 'individual' ? '個別採点' : MODE_NAMES[showModal]),
        date: new Date(),
        mode: showModal,
        judgeMode: showModal === 'individual' ? 'D/E' : judgeMode,
        eJudgeCount,
        apparatus: showModal === 'competition' ? selectedApparatus : undefined,
        athletes: [],
        teamScoring: showModal === 'competition' && teamTopN > 0 ? { topN: teamTopN } : undefined,
      };
      await db.sessions.add(session);
      rememberSession(session.id);
      navigate(`/${session.mode}/${session.id}${session.mode === 'competition' ? '?new=1' : ''}`);
    } catch {
      window.alert('セッションを作成できませんでした。空き容量を確認して、もう一度お試しください。');
    } finally {
      setCreating(false);
    }
  };

  const resumeSession = (session: Session) => {
    rememberSession(session.id);
    navigate(`/${session.mode}/${session.id}`);
  };

  const deleteSession = async (session: Session) => {
    if (blockedByOtherPane(session.id)) return;
    if (!window.confirm(`「${session.name}」と、このセッションの採点メモをすべて削除しますか？`)) return;
    try {
      await db.transaction('rw', db.sessions, db.memoRecords, db.rotations, async () => {
        await db.memoRecords.where('sessionId').equals(session.id).delete();
        await db.rotations.where('sessionId').equals(session.id).delete();
        await db.sessions.delete(session.id);
      });
    } catch {
      window.alert('削除できませんでした。もう一度お試しください。');
    }
  };

  const commitEdit = async () => {
    const name = editingName.trim();
    if (editingId && name) {
      try {
        await db.sessions.update(editingId, { name });
      } catch {
        window.alert('名前を保存できませんでした。もう一度お試しください。');
        return;
      }
    }
    setEditingId(current => current === editingId ? null : current);
  };

  // 更新されて最初の起動なら、何が変わったかを閉じるまで出す
  const [notesClosed, setNotesClosed] = useState(false);
  const notes = sessions && !isPane && !notesClosed ? unseenNotes(sessions.length > 0) : null;
  const firstRun = !isPane && sessions?.length === 0 && !notes;
  useEffect(() => { if (firstRun) markVersionSeen(); }, [firstRun]);
  const closeNotes = () => {
    markVersionSeen();
    setNotesClosed(true);
  };

  const latest = sessions?.find(session => session.id === lastSessionId) ?? sessions?.[0];
  const query = search.trim().normalize('NFKC').toLocaleLowerCase('ja-JP');
  const filtered = (sessions ?? []).filter(session =>
    (filter === 'all' || session.mode === filter) &&
    `${session.name} ${sessionDetails(session)} ${session.apparatus ?? ''}`.normalize('NFKC').toLocaleLowerCase('ja-JP').includes(query)
  );

  return (
    <div className="memo-home">
      <header className="memo-mast">
        <div className="memo-mast-inner">
          <div aria-hidden="true" className="memo-rings"><i /><i /></div>
          <div className="memo-brand">
            <p>男子体操の採点メモ</p>
            <h1>MAG <span>Judge Memo</span></h1>
            <div className="memo-update">
              <strong>v{version}</strong>
              {updateCheck.status !== 'unknown' && (
                <>
                  <span role="status">
                    {UPDATE_TEXT[updateCheck.status]}
                    {updateCheck.status === 'latest' && updateCheck.checkedAt &&
                      `（${updateCheck.checkedAt.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })} 確認）`}
                  </span>
                  <button disabled={updateCheck.status === 'checking' || updateCheck.status === 'updating'}
                    onClick={() => void checkForUpdate(true)}>更新を確認</button>
                </>
              )}
            </div>
          </div>
          <div className="memo-mast-actions">
            {isPane ? (
              <button className="memo-settings" onClick={closePane}>
                <span aria-hidden="true">×</span> この画面を閉じる
              </button>
            ) : (
              <button className="memo-settings memo-split" onClick={() => setSplitOpen(true)}>
                <i aria-hidden="true" /> 2画面で開く
              </button>
            )}
            <button className="memo-settings" onClick={() => setShowSettings(true)}>
              <span aria-hidden="true">⚙</span> 設定
            </button>
          </div>
        </div>
      </header>

      <main className="memo-main">
        {notes && (
          <section className="memo-notes" aria-labelledby="notes-title">
            <div>
              <h2 id="notes-title">v{version} に更新しました</h2>
              {notes.map(note => (
                <div key={note.version}>
                  {notes.length > 1 && <h3>v{note.version}</h3>}
                  <ul>{note.changes.map(change => <li key={change}>{change}</li>)}</ul>
                </div>
              ))}
            </div>
            <button onClick={closeNotes}>閉じる</button>
          </section>
        )}
        {clip?.cut && (
          <section className="memo-clip" aria-label="切り取り中の採点">
            <p><strong>{clip.label}を切り取り中です。</strong>移したいセッションを開き、採点画面の「⋮」か一覧から貼り付けてください。</p>
            <button onClick={() => {
              if (window.confirm(`切り取った${clip.label}を捨てますか？ 元に戻せません。`)) void discardClip();
            }}>捨てる</button>
          </section>
        )}
        {latest && (
          <section className="memo-resume" aria-label="最近のセッション">
            <div>
              <p>最近のセッション</p>
              <h2>{latest.name}</h2>
              <span>{sessionDetails(latest)}</span>
            </div>
            <button onClick={() => resumeSession(latest)}>採点を再開 <span aria-hidden="true">→</span></button>
          </section>
        )}

        <section className="memo-section" aria-labelledby="mode-title">
          <h2 id="mode-title">新しいセッション</h2>
          <div className="memo-modes">
            {MODES.map(({ mode, label, description }) => (
              <button key={mode} className={`memo-mode memo-mode-${mode}`} onClick={() => openCreate(mode)}>
                <span aria-hidden="true" className="memo-symbol"><i /><i /><i /></span>
                <span className="memo-mode-copy"><strong>{label}モード</strong><small>{description}</small></span>
                <span aria-hidden="true" className="memo-arrow">↗</span>
              </button>
            ))}
          </div>
        </section>

        <section className="memo-section memo-history" aria-labelledby="history-title">
          <header>
            <h2 id="history-title">過去のセッション</h2>
            {sessions && sessions.length > 0 && (
              <label className="memo-search">
                <span className="memo-lens" aria-hidden="true" />
                <input type="search" aria-label="セッションを検索" placeholder="名前・種目で検索"
                  value={search} onChange={event => setSearch(event.target.value)} />
              </label>
            )}
          </header>
          {sessions && sessions.length > 0 && (
            <div className="memo-filters" role="group" aria-label="モードで絞り込み">
              <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>すべて <small>{sessions.length}</small></button>
              {MODES.map(({ mode, label }) => (
                <button key={mode} aria-pressed={filter === mode} onClick={() => setFilter(mode)}>
                  {label} <small>{sessions.filter(session => session.mode === mode).length}</small>
                </button>
              ))}
            </div>
          )}
          {filtered.length > 0 ? (
            <ul className="memo-records">
              {filtered.map(session => (
                <li key={session.id}>
                  {editingId === session.id ? (
                    <form className="memo-edit" onSubmit={event => { event.preventDefault(); void commitEdit(); }}
                      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) void commitEdit(); }}>
                      <input aria-label="新しいセッション名" autoFocus value={editingName}
                        onChange={event => setEditingName(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'Escape' && !event.nativeEvent.isComposing) setEditingId(null);
                        }} />
                      <button type="submit" onMouseDown={event => event.preventDefault()}>保存</button>
                      <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => setEditingId(null)}>取消</button>
                    </form>
                  ) : (
                    <>
                      <button className="memo-record-link" onClick={() => resumeSession(session)}>
                        <strong>{session.name}</strong><small>{sessionDetails(session)}</small>
                      </button>
                      <button className="memo-row-action" aria-label={`${session.name}の名前を変更`}
                        onClick={() => { setEditingId(session.id); setEditingName(session.name); }}>名前変更</button>
                      <button className="memo-row-action memo-delete" aria-label={`${session.name}を削除`}
                        onClick={() => void deleteSession(session)}>削除</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="memo-empty" role="status">
              <span className="memo-empty-sheet" aria-hidden="true" />
              <p>{!sessions ? '読み込み中…' : sessions.length === 0 ? '保存したセッションがここに表示されます' : '条件に合うセッションがありません'}</p>
              {sessions && sessions.length > 0 && (
                <button onClick={() => { setSearch(''); setFilter('all'); }}>絞り込みを解除</button>
              )}
            </div>
          )}
        </section>
        <footer className="memo-version">v{version} <span>／</span> {__BUILD_DATE__}</footer>
      </main>

      {showModal && (
        <dialog className="memo-dialog" ref={dialogRef} aria-labelledby="create-title"
          onCancel={event => { event.preventDefault(); if (!creating) setShowModal(null); }}
          onClick={event => { if (event.target === event.currentTarget && !creating) setShowModal(null); }}>
          <div className="memo-dialog-body">
            <h2 id="create-title">{MODE_NAMES[showModal]}セッション作成</h2>
            <label className="memo-field">セッション名 <small>任意</small>
              <input value={sessionName} onChange={event => setSessionName(event.target.value)} />
            </label>
            {showModal !== 'individual' && (
                <fieldset><legend>審判</legend><div className="memo-options">
                  {(['D', 'E', 'D/E'] as const).map(mode => (
                    <button key={mode} aria-pressed={judgeMode === mode} onClick={() => setJudgeMode(mode)}>
                      {mode === 'D/E' ? mode : `${mode}審判`}
                    </button>
                  ))}
                </div></fieldset>
            )}
            <fieldset><legend>E審判人数</legend><div className="memo-options memo-six">
              {[1, 2, 3, 4, 5, 6].map(n => (
                <button key={n} aria-label={`${n}人`} aria-pressed={eJudgeCount === n} onClick={() => setEJudgeCount(n)}>{n}</button>
              ))}
              {showModal === 'individual' && (
                <button className="memo-option-wide" aria-pressed={eJudgeCount === 0} onClick={() => setEJudgeCount(0)}>
                  なし（E決定だけを入力）
                </button>
              )}
            </div></fieldset>
            {showModal === 'competition' && (
              <>
                <fieldset><legend>種目</legend><div className="memo-options">
                  {APPARATUS_LIST.map(apparatus => (
                    <button key={apparatus.code} aria-pressed={selectedApparatus === apparatus.code}
                      onClick={() => setSelectedApparatus(apparatus.code)}>{apparatus.code} {apparatus.name}</button>
                  ))}
                </div></fieldset>
                <div className="memo-team-settings">
                  <label>団体スコア
                    <select value={teamTopN} onChange={event => setTeamTopN(Number(event.target.value))}>
                      <option value={0}>団体なし</option>
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n}>上位{n}人</option>)}
                    </select>
                  </label>
                  <p>{teamTopN > 0
                    ? `団体登録した選手の上位${teamTopN}人の決定点を合計します。`
                    : '個人の順位だけを出します。団体の登録欄は表示しません。'}</p>
                </div>
                <p className="memo-dialog-hint">作成後の「ローテ追加」で選手を登録できます。</p>
              </>
            )}
            <div className="memo-dialog-actions">
              <button disabled={creating} onClick={() => setShowModal(null)}>キャンセル</button>
              <button className="memo-primary" disabled={creating} onClick={() => void createSession()}>{creating ? '作成中…' : '作成'}</button>
            </div>
          </div>
        </dialog>
      )}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </div>
  );
}
