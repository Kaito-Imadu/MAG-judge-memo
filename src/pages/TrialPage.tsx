import { useState, useRef, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { APPARATUS_LIST } from '../constants/apparatus';
import type { Apparatus } from '../types';
import {
  exportAthleteSheet,
  buildSheetFilename,
  generateBulkSheets,
} from '../utils/exportSheet';
import { shareFiles } from '../utils/share';
import { useSessionScores, rankBy } from '../hooks/useSessionScores';
import { useThemeColor } from '../hooks/useThemeColor';
import { useSheetPageAction } from '../hooks/useSheetPageAction';
import { useTrialSheets, trialSheetsOf } from '../hooks/useTrialSheets';
import SheetNotice from '../components/SheetNotice';
import { planTrialSheets } from '../utils/sheetPaste';
import RankingModal from '../components/RankingModal';
import MissingSession from '../components/MissingSession';
import { formatScore, FINAL_SCORE_DECIMALS } from '../utils/scoreCalc';
import { hasMemoContent } from '../utils/memoContent';
import { moveTrialAthlete, renameTrialAthlete } from '../utils/trialAthletes';
import { blockedByOtherPane } from '../utils/splitView';

export default function TrialPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  useThemeColor('brand');
  const navigate = useNavigate();
  const session = useLiveQuery(async () => (sessionId && await db.sessions.get(sessionId)) || null, [sessionId]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAthlete = searchParams.get('athlete');
  const selectedAthlete = requestedAthlete && session?.athletes.includes(requestedAthlete)
    ? requestedAthlete : session?.athletes[0];
  const setSelectedAthlete = (name: string) => setSearchParams({ athlete: name }, { replace: true });
  const [newAthlete, setNewAthlete] = useState('');
  const [exporting, setExporting] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkText, setBulkText] = useState('');
  // 一括共有用: チェック済み選手名の Set
  const [checkedAthletes, setCheckedAthletes] = useState<Set<string>>(new Set());
  const [bulkExporting, setBulkExporting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  // セッション名インライン編集
  const [editingSessionName, setEditingSessionName] = useState(false);
  const [sessionNameDraft, setSessionNameDraft] = useState('');
  // 選手名の変更（採点メモは引き継ぐ）
  const [renaming, setRenaming] = useState<{ from: string; draft: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [showRanking, setShowRanking] = useState(false);
  const sessionScores = useSessionScores(sessionId);
  const { busy, run } = useSheetPageAction();
  const { notice, closeNotice, clip, copy, cut, paste, undoPaste, removeRecords, undoRemove } = useTrialSheets(run);

  const addAthlete = async () => {
    if (!session || !newAthlete.trim()) return;
    const name = newAthlete.trim();
    if (session.athletes.includes(name)) {
      setNewAthlete('');
      inputRef.current?.focus();
      return;
    }
    await db.sessions.where('id').equals(session.id).modify(s => {
      if (!s.athletes.includes(name)) s.athletes.push(name);
    });
    setNewAthlete('');
    setSelectedAthlete(name);
    // 追加後にフォーカスを戻して次の入力をすぐに始められるようにする
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const addBulkAthletes = async () => {
    if (!session || !bulkText.trim()) return;
    const names = [...new Set(bulkText
      .split(/[\r\n\t,，、。]+/)
      .map(n => n.trim())
      .filter(n => n.length > 0 && !session.athletes.includes(n)))];
    if (names.length === 0) {
      setShowBulk(false);
      setBulkText('');
      return;
    }
    await db.sessions.where('id').equals(session.id).modify(s => {
      s.athletes = [...new Set([...s.athletes, ...names])];
    });
    setSelectedAthlete(names[names.length - 1]);
    setShowBulk(false);
    setBulkText('');
  };

  const removeAthlete = async (name: string) => {
    if (!session || blockedByOtherPane(session.id)) return;
    const scored = scoredCountOf(name);
    const warning = scored > 0 ? `\n記録済みの ${scored} 種目の採点メモも消え、元に戻せません。` : '';
    if (!window.confirm(`「${name}」を削除しますか？${warning}`)) return;
    await db.transaction('rw', db.sessions, db.memoRecords, async () => {
      await db.sessions.where('id').equals(session.id).modify(s => {
        s.athletes = s.athletes.filter(a => a !== name);
      });
      await db.memoRecords.where('sessionId').equals(session.id).filter(r => r.athleteName === name).delete();
    });
    if (selectedAthlete === name) setSearchParams({}, { replace: true });
    setCheckedAthletes(prev => {
      if (!prev.has(name)) return prev;
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
  };

  const commitAthleteName = async () => {
    if (!session || !renaming) return;
    const { from: name, draft } = renaming;
    const next = draft.trim();
    setRenaming(null);
    if (!next || next === name || blockedByOtherPane(session.id)) return;
    if (!await renameTrialAthlete(session.id, name, next)) {
      window.alert(`「${next}」はすでに登録されています。`);
      return;
    }
    setSelectedAthlete(next);
    setCheckedAthletes(prev => new Set([...prev].map(a => a === name ? next : a)));
  };

  const scoredCountOf = (athlete: string) =>
    APPARATUS_LIST.filter(a => hasMemoContent(sessionScores?.byAthlete.get(athlete)?.get(a.code)?.record)).length;

  // 全選手のAA合計＋順位を計算（デジタルスコアの決定点合計）
  const aaRanking = useMemo(() => {
    if (!session || !sessionScores) return new Map<string, { rank: number | undefined; total: number | undefined }>();
    const rows = session.athletes.map(name => {
      const m = sessionScores.byAthlete.get(name);
      let total = 0;
      let any = false;
      APPARATUS_LIST.forEach(a => {
        const e = m?.get(a.code);
        if (e && typeof e.final === 'number') {
          total += e.final;
          any = true;
        }
      });
      return { name, total: any ? Math.round(total * 1000) / 1000 : undefined };
    });
    const ranked = rankBy(rows, r => r.total);
    const map = new Map<string, { rank: number | undefined; total: number | undefined }>();
    for (const r of ranked) map.set(r.item.name, { rank: r.rank, total: r.score });
    return map;
  }, [session, sessionScores]);

  const openJudge = (apparatus: Apparatus) => {
    if (!selectedAthlete || !sessionId) return;
    navigate(`/trial/${sessionId}/judge/${encodeURIComponent(selectedAthlete)}/${apparatus}`);
  };

  // 選択中選手の採点済み種目数
  const selectedScoredCount = selectedAthlete ? scoredCountOf(selectedAthlete) : 0;

  // チェック可能な選手（採点済み1つ以上）
  const checkableAthletes = session?.athletes.filter(a => scoredCountOf(a) > 0) ?? [];
  const checkedTargets = checkableAthletes.filter(name => checkedAthletes.has(name));
  const validCheckedCount = checkedTargets.length;

  const toggleCheck = (name: string) => {
    setCheckedAthletes(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleCheckAll = () => {
    if (validCheckedCount === checkableAthletes.length && checkableAthletes.length > 0) {
      setCheckedAthletes(new Set());
    } else {
      setCheckedAthletes(new Set(checkableAthletes));
    }
  };

  // チェックした選手の、採点のある種目をまとめて移す。選手は名簿に残る
  const checkedSheets = () => trialSheetsOf(sessionId!, checkedTargets)
    .filter(sheet => sessionScores?.scored.some(e => e.record.id === sheet.recordId && hasMemoContent(e.record)));
  const uncheckAll = () => setCheckedAthletes(new Set());
  const cutChecked = () => {
    if (blockedByOtherPane(sessionId!)) return;
    const sheets = checkedSheets();
    return cut(sheets, () => removeRecords(sheets.map(sheet => sheet.recordId)), { animate: false, leaveList: uncheckAll });
  };
  const pasteSheets = () => {
    if (!session || blockedByOtherPane(session.id)) return;
    return paste(session.id, held => planTrialSheets(session, held), { open: () => {}, undone: () => {} });
  };

  const handleExport = async () => {
    if (!selectedAthlete || !session || !sessionId) return;
    if (selectedScoredCount === 0) {
      window.alert('採点済みの種目がありません。');
      return;
    }
    setExporting(true);
    try {
      const result = await exportAthleteSheet(
        sessionId, selectedAthlete, session.name, session.date, session.eJudgeCount,
      );
      if (!result) {
        window.alert('採点済みの種目がありません。');
        return;
      }
      const filename = buildSheetFilename(selectedAthlete, result.scored, session.name, session.date);
      await shareFiles([new File([result.blob], filename, { type: 'image/png' })], filename);
    } catch {
      window.alert('画像を作成できませんでした。もう一度お試しください。');
    } finally {
      setExporting(false);
    }
  };

  const handleBulkExport = async () => {
    if (!session || !sessionId) return;
    // 有効な選手名のみ抽出（削除済み等を除外）
    const targets = checkedTargets;
    if (targets.length === 0) return;
    setBulkExporting(true);
    setBulkProgress({ done: 0, total: targets.length, name: '' });
    try {
      const result = await generateBulkSheets(
        sessionId,
        targets,
        session.name,
        session.date,
        session.eJudgeCount,
        (done, total, name) => setBulkProgress({ done, total, name }),
      );
      if (result.items.length === 0) {
        window.alert('採点済みの種目がある選手がいませんでした。');
        return;
      }
      await shareFiles(
        result.items.map(it => new File([it.blob], it.filename, { type: 'image/png' })),
        `${session.name} 採点結果`,
      );
    } catch {
      window.alert('画像を作成できませんでした。人数を減らして、もう一度お試しください。');
    } finally {
      setBulkExporting(false);
      setBulkProgress(null);
    }
  };

  const commitSessionName = async () => {
    if (!session) return;
    const trimmed = sessionNameDraft.trim();
    if (!trimmed || trimmed === session.name) {
      setEditingSessionName(false);
      setSessionNameDraft('');
      return;
    }
    await db.sessions.update(session.id, { name: trimmed });
    setEditingSessionName(false);
    setSessionNameDraft('');
  };

  if (session === null) return <MissingSession />;
  if (!session || session.id !== sessionId) return null;

  const allCheckableSelected =
    checkableAthletes.length > 0 && validCheckedCount === checkableAthletes.length;

  return (
    <div inert={busy} className="relative h-full flex flex-col overflow-hidden bg-bg-light text-slate-900 dark:bg-bg-dark dark:text-slate-100">
      <header
        className="bg-primary text-white px-2 sm:px-4 pb-2.5 flex items-center gap-1 sm:gap-3 shrink-0"
        style={{ paddingTop: 'max(var(--app-top-inset), 0.625rem)' }}
      >
        <button onClick={() => navigate('/')}
          className="shrink-0 rounded-md text-white/85 hover:text-white hover:bg-white/10 text-sm font-medium min-h-[44px] px-2">ホーム</button>
        {editingSessionName ? (
          <input
            autoFocus
            value={sessionNameDraft}
            onChange={e => setSessionNameDraft(e.target.value)}
            onKeyDown={e => {
              // IME 変換確定の Enter / Escape では確定・取消しない
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              if (e.key === 'Enter') commitSessionName();
              else if (e.key === 'Escape') { setEditingSessionName(false); setSessionNameDraft(''); }
            }}
            onBlur={commitSessionName}
            className="font-bold rounded-md px-2 py-1 min-h-[44px] bg-white/10 text-white placeholder-white/50 border border-white/30 focus:border-white min-w-0"
          />
        ) : (
          <button
            onClick={() => { setSessionNameDraft(session.name); setEditingSessionName(true); }}
            title="セッション名を変更"
            className="min-w-0 font-bold hover:bg-white/10 rounded px-2 py-1 min-h-[44px] transition-colors flex items-center gap-1.5">
            <span className="truncate">{session.name}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="opacity-60">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
            </svg>
          </button>
        )}
        <button onClick={() => setShowRanking(true)}
          className="ml-auto shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 min-h-[44px] text-sm font-bold">
          <span aria-hidden="true">🏆</span>
          <span>ランキング</span>
        </button>
        <span className="hidden sm:inline shrink-0 text-sm text-white/70">
          {session.judgeMode}審判
          {session.judgeMode === 'E' ? ` (${session.eJudgeCount}人)` : ''}
        </span>
      </header>

      <div className="flex flex-col sm:flex-row flex-1 min-h-0 overflow-y-auto sm:overflow-hidden">
        {/* 左: 選手一覧 */}
        <div className="w-full sm:w-64 max-h-[45dvh] sm:max-h-none border-b sm:border-b-0 sm:border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 flex flex-col shrink-0">
          <div className="p-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-2">
            <span className="font-bold text-sm text-gray-700 dark:text-gray-300">
              選手一覧
              {session.athletes.length > 0 && (
                <span className="ml-1.5 text-xs font-normal text-gray-400">{session.athletes.length}名</span>
              )}
            </span>
            <button
              onClick={() => { setShowBulk(true); setTimeout(() => document.getElementById('bulk-input')?.focus(), 50); }}
              className="text-xs text-accent font-medium px-2 py-1 rounded hover:bg-accent/10 min-h-[44px]"
              title="複数選手を一括入力">
              一括
            </button>
          </div>

          {/* 一括入力パネル */}
          {showBulk && (
            <div className="p-2 border-b border-gray-200 dark:border-gray-700 bg-accent/5">
              <p className="text-xs text-gray-500 mb-1">改行・読点・コンマで区切って入力（表計算からの貼り付けも可）</p>
              <textarea
                id="bulk-input"
                value={bulkText}
                onChange={e => setBulkText(e.target.value)}
                placeholder={"田中太郎\n山田花子\n佐藤次郎"}
                rows={4}
                className="w-full px-2 py-1.5 text-sm rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 resize-none"
              />
              <div className="flex gap-1 mt-1">
                <button onClick={addBulkAthletes}
                  className="flex-1 py-1.5 min-h-[44px] text-sm font-bold text-white bg-accent rounded hover:bg-primary">
                  追加
                </button>
                <button onClick={() => { setShowBulk(false); setBulkText(''); }}
                  className="px-3 py-1.5 text-sm text-gray-500 hover:text-gray-700 min-h-[44px] rounded hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-800">
                  キャンセル
                </button>
              </div>
            </div>
          )}

          {clip && (
            <div className="p-2 border-b border-gray-200 dark:border-gray-700">
              <button onClick={pasteSheets} title={`${clip.label}を貼り付け`}
                className="w-full min-h-[44px] rounded border border-accent text-accent dark:text-sky-300 text-sm font-bold">
                用紙を貼り付け（{clip.items.length}枚）
              </button>
            </div>
          )}

          {/* 一括共有ツールバー（採点済みがいる場合のみ） */}
          {checkableAthletes.length > 0 && (
            <div className="px-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 flex items-center gap-2">
              <label className="min-h-[44px] flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allCheckableSelected}
                  onChange={toggleCheckAll}
                  className="w-5 h-5 accent-accent cursor-pointer"
                />
                <span>全選択</span>
              </label>
              <span className="ml-auto text-xs text-gray-500">
                {validCheckedCount}/{checkableAthletes.length}
              </span>
            </div>
          )}

          {/* 選手リスト */}
          <div className="flex-1 overflow-y-auto">
            {session.athletes.map(name => {
              const doneCount = scoredCountOf(name);
              const checkable = doneCount > 0;
              const checked = checkedAthletes.has(name);
              return (
                <div key={name}
                  className={`flex items-center px-2 py-0 cursor-pointer border-b border-gray-100 dark:border-gray-700 ${
                    selectedAthlete === name
                      ? 'bg-accent/10 border-l-4 border-l-accent'
                      : 'border-l-4 border-l-transparent hover:bg-gray-50 dark:hover:bg-gray-700/50'
                  }`}>
                  {/* 一括共有用チェックボックス */}
                  <label
                    className={`pl-1 pr-2 min-h-[44px] flex items-center ${checkable ? 'cursor-pointer' : 'cursor-not-allowed opacity-30'}`}
                    onClick={e => e.stopPropagation()}
                    title={checkable ? '共有・コピー・切り取りの対象にする' : '採点済み種目がないため選択不可'}
                  >
                    <input
                      type="checkbox"
                      aria-label={`${name}を選ぶ`}
                      disabled={!checkable}
                      checked={checkable && checked}
                      onChange={() => checkable && toggleCheck(name)}
                      className="w-5 h-5 accent-accent cursor-pointer disabled:cursor-not-allowed"
                    />
                  </label>
                  <button onClick={() => setSelectedAthlete(name)}
                    aria-pressed={selectedAthlete === name}
                    className="min-w-0 flex-1 text-left text-sm font-medium text-gray-800 dark:text-gray-200 min-h-[44px] flex items-center gap-2 flex-wrap">
                    <span className="break-all">{name}</span>
                    {/* 採点済み種目数バッジ */}
                    {doneCount > 0 && (
                      <span className="text-xs text-success font-bold">{doneCount}/6</span>
                    )}
                    {/* 順位＋AA合計 */}
                    {(() => {
                      const r = aaRanking.get(name);
                      if (!r || typeof r.total !== 'number') return null;
                      return (
                        <span className="text-[10px] font-bold text-accent dark:text-sky-300 flex items-center gap-1">
                          <span>{r.rank}位</span>
                          <span className="font-mono">{formatScore(r.total, FINAL_SCORE_DECIMALS)}</span>
                        </span>
                      );
                    })()}
                  </button>
                  <button onClick={() => removeAthlete(name)} aria-label={`${name}を削除`}
                    className="text-gray-500 dark:text-gray-400 hover:text-danger text-lg px-2 min-h-[44px] leading-none">
                    ×
                  </button>
                </div>
              );
            })}

            {session.athletes.length === 0 && !showBulk && (
              <div className="p-4 text-center text-gray-400 text-sm">
                下の欄から選手を追加
              </div>
            )}
          </div>

          {/* 一括共有ボタン（チェック1名以上のとき） */}
          {validCheckedCount > 0 && (
            <div className="p-2 border-t border-gray-200 dark:border-gray-700 bg-accent/5">
              <button
                onClick={handleBulkExport}
                disabled={bulkExporting}
                className="w-full py-2 min-h-[44px] rounded bg-accent text-white font-bold text-sm hover:bg-primary disabled:opacity-50">
                {bulkExporting
                  ? (bulkProgress
                    ? `${bulkProgress.done}/${bulkProgress.total}人 処理中...`
                    : '作成中...')
                  : `選択中を一括共有 (${validCheckedCount}名)`}
              </button>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button onClick={() => copy(checkedSheets(), uncheckAll)}
                  className="min-h-[44px] rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm font-bold">コピー</button>
                <button onClick={cutChecked}
                  className="min-h-[44px] rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm font-bold">切り取り</button>
              </div>
              {bulkExporting && bulkProgress && (
                <p className="text-xs text-gray-500 mt-1 truncate" title={bulkProgress.name}>
                  {bulkProgress.name}
                </p>
              )}
            </div>
          )}

          {/* 選手追加入力（常に表示） */}
          {!showBulk && (
            <div className="p-2 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50">
              <div className="flex gap-1">
                <input
                  ref={inputRef}
                  value={newAthlete}
                  onChange={e => setNewAthlete(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && addAthlete()}
                  aria-label="追加する選手名" placeholder="選手名を入力"
                  className="min-w-0 flex-1 px-2 py-2 text-sm rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 min-h-[44px]"
                />
                <button
                  onClick={addAthlete}
                  disabled={!newAthlete.trim()}
                  className="px-3 py-2 rounded bg-accent text-white font-bold text-sm disabled:opacity-40 hover:bg-primary min-h-[44px]">
                  追加
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 右: 種目ダッシュボード */}
        <main className="sm:flex-1 min-w-0 sm:overflow-y-auto flex flex-col px-4 py-5 sm:p-8">
          {selectedAthlete ? (
            <div className="my-auto mx-auto w-full max-w-2xl">
              <div className="mb-5 sm:mb-7 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-slate-300 dark:border-slate-700 pb-3">
                {renaming?.from === selectedAthlete ? (
                  <input autoFocus aria-label="選手名を変更" value={renaming.draft}
                    onChange={e => setRenaming({ from: selectedAthlete, draft: e.target.value })}
                    onKeyDown={e => {
                      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                      if (e.key === 'Enter') e.currentTarget.blur();
                      else if (e.key === 'Escape') setRenaming(null);
                    }}
                    onBlur={() => void commitAthleteName()}
                    className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-accent bg-white px-2 text-2xl font-bold dark:bg-gray-800" />
                ) : (
                  <h2 className="min-w-0 break-all text-2xl sm:text-3xl font-bold tracking-tight">{selectedAthlete}</h2>
                )}
                <div className="mr-auto flex gap-1">
                  {([
                    { label: '名前を変更', onClick: () => setRenaming({ from: selectedAthlete, draft: selectedAthlete }), disabled: false },
                    { label: '↑', title: '順番を1つ上げる', onClick: () => moveTrialAthlete(session.id, selectedAthlete, -1),
                      disabled: session.athletes[0] === selectedAthlete },
                    { label: '↓', title: '順番を1つ下げる', onClick: () => moveTrialAthlete(session.id, selectedAthlete, 1),
                      disabled: session.athletes.at(-1) === selectedAthlete },
                  ]).map(({ label, title, onClick, disabled }) => (
                    <button key={label} title={title} aria-label={title} disabled={disabled}
                      onClick={() => void onClick()}
                      className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 dark:border-slate-600 px-3 text-sm font-bold
                                 text-slate-600 dark:text-slate-300 hover:border-accent hover:text-accent disabled:opacity-30">
                      {label}
                    </button>
                  ))}
                </div>
                <span className="shrink-0 text-sm font-medium text-slate-600 dark:text-slate-300">記録済み <strong className="text-success tabular-nums">{selectedScoredCount} / 6</strong> 種目</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3">
                {APPARATUS_LIST.map(a => {
                  const entry = sessionScores?.byAthlete.get(selectedAthlete)?.get(a.code);
                  const done = hasMemoContent(entry?.record);
                  return (
                    <button key={a.code} onClick={() => openJudge(a.code)}
                      className={`rounded-xl border-2 bg-white dark:bg-gray-800 shadow-md text-left px-4 py-3 sm:px-5 sm:py-4 min-w-0 hover:shadow-lg transition-colors ${
                        done
                          ? 'border-success/60 bg-success/5 dark:bg-success/10 hover:border-success'
                          : 'border-slate-200 dark:border-gray-700 hover:border-accent'
                      }`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-base sm:text-lg font-bold">{a.name}</span>
                        <span className="font-mono text-sm font-bold tracking-wider text-primary dark:text-sky-300">{a.code}</span>
                      </div>
                      <div className={`mt-3 min-h-7 flex items-center gap-1.5 text-xs ${
                        done ? 'text-primary dark:text-sky-200' : 'text-slate-500 dark:text-slate-400'
                      }`}>
                        {typeof entry?.final === 'number' ? (
                          <><span>決定点</span><strong className="text-lg sm:text-xl tabular-nums">{formatScore(entry.final, FINAL_SCORE_DECIMALS)}</strong></>
                        ) : (
                          <><span aria-hidden="true" className={`h-2 w-2 rounded-full border border-current ${done ? 'bg-current' : ''}`} />{done ? '記録あり' : '未記入'}</>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
              {/* 共有ボタン */}
              <div className="mt-5 text-right">
                <button onClick={handleExport}
                  disabled={exporting || selectedScoredCount === 0}
                  className="px-5 py-2.5 min-h-[44px] rounded-lg bg-accent text-white text-sm font-bold
                             hover:bg-primary disabled:opacity-50 transition-colors">
                  {exporting
                    ? '作成中...'
                    : selectedScoredCount === 0
                      ? '採点結果を共有（未採点）'
                      : `採点結果を共有 (${selectedScoredCount}/6)`}
                </button>
              </div>
            </div>
          ) : (
            <div className="m-auto p-5 text-center text-slate-600 dark:text-slate-300">
              選手を追加すると、種目を選んで採点できます。
            </div>
          )}
        </main>
      </div>

      <SheetNotice notice={showRanking ? null : notice} onUndo={{ removed: () => undoRemove(), pasted: undoPaste }} onClose={closeNotice} />

      {showRanking && sessionId && (
        <RankingModal
          sessionId={sessionId}
          sessionName={session.name}
          sessionDate={session.date}
          mode="trial"
          athletes={session.athletes}
          eJudgeCount={session.eJudgeCount}
          onClose={() => setShowRanking(false)}
        />
      )}
    </div>
  );
}
