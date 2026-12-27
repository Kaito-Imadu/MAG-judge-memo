import { useState, useMemo } from 'react';
import { Navigate, useParams, useNavigate } from 'react-router-dom';
import { db } from '../db/database';
import type { MemoRecord } from '../db/database';
import { useSheetSelection, type SelectionMark } from '../hooks/useSheetSelection';
import { useTrialSheets, trialSheet, trialSheetsOf } from '../hooks/useTrialSheets';
import { SelectMark, SelectionBar, SelectionHeaderButtons } from '../components/SheetSelection';
import { planPasteHere, planTrialSheets } from '../utils/sheetPaste';
import { blockedByOtherPane } from '../utils/splitView';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Apparatus } from '../types';
import JudgeSheet from '../components/JudgeSheet';
import SheetGate from '../components/SheetGate';
import RankingModal from '../components/RankingModal';
import MissingSession from '../components/MissingSession';
import { APPARATUS_LIST, APPARATUS_MAP } from '../constants/apparatus';
import SheetThumbnail from '../components/SheetThumbnail';
import { calcFinal, getEFinal, getBonusValue, formatScore, formatNatural, formatBonus, E_FINAL_DECIMALS, FINAL_SCORE_DECIMALS } from '../utils/scoreCalc';
import { useSessionScores, rankBy } from '../hooks/useSessionScores';
import { useScrollToActive } from '../hooks/useScrollToActive';
import { useSheetHistory } from '../hooks/useSheetHistory';
import SheetNotice from '../components/SheetNotice';
import { useSheetPageAction } from '../hooks/useSheetPageAction';
import { hasMemoContent } from '../utils/memoContent';
import { trialRecordId } from '../utils/trialAthletes';

const THUMB_W = 420;
const THUMB_H = 252;

function ThumbCard({ rec, apparatus, athleteName, eJudgeCount, isActive, mark, onClick, rank }: {
  rec: MemoRecord | undefined;
  apparatus: Apparatus;
  athleteName: string;
  eJudgeCount: number;
  isActive: boolean;
  mark?: SelectionMark; // 選択中だけ
  onClick: () => void;
  rank?: number;
}) {
  const ds = rec?.digitalScores;
  const eFinalVal = ds ? getEFinal(ds) : undefined;
  const finalVal = ds ? calcFinal(ds, apparatus) : undefined;
  const bonus = getBonusValue(ds, apparatus);
  const decimals = E_FINAL_DECIMALS;
  const cardRef = useScrollToActive(isActive);

  return (
    <div ref={cardRef}
      className={`flex flex-col items-center gap-0.5 p-1 rounded-lg border-2 transition-all
                  ${
        isActive
          ? 'border-accent bg-accent/5 shadow-md'
          : 'border-gray-200 dark:border-gray-700 hover:border-accent/50 hover:shadow'
      }`}>
      <button onClick={onClick} disabled={mark === 'disabled'} aria-pressed={mark && mark === 'on'} className="w-full active:scale-95 relative">
        <SheetThumbnail rec={rec} apparatus={apparatus} eJudgeCount={eJudgeCount} mode="trial" athleteName={athleteName}
          width={THUMB_W} height={THUMB_H} />
        {rank !== undefined && (
          <span
            className={`absolute top-1 left-1 px-1.5 py-0.5 rounded-md text-xs font-bold leading-tight shadow
                        ${rank === 1 ? 'bg-yellow-400 text-yellow-900' :
                          rank === 2 ? 'bg-gray-300 text-gray-800' :
                          rank === 3 ? 'bg-amber-600 text-white' :
                                       'bg-primary text-white'}`}
          >
            {rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `${rank}位`}
          </span>
        )}
        <SelectMark mark={mark} />
      </button>
      <div className="flex items-center gap-1 w-full px-1 mt-1">
        <button onClick={onClick}
          className={`text-sm font-bold truncate flex-1 text-left ${
            isActive ? 'text-accent' : 'text-gray-700 dark:text-gray-200'
          }`}>
          {athleteName}
        </button>
        {hasMemoContent(rec) && (
          <span className="text-success text-[11px] font-bold shrink-0">済</span>
        )}
      </div>
      {ds && (
        <div className="flex items-center gap-2 w-full px-1 text-xs font-mono text-gray-600 dark:text-gray-400">
          <span>D <span className="font-bold text-gray-800 dark:text-gray-200">{formatNatural(ds.d) || '-'}</span></span>
          <span>E <span className="font-bold text-gray-800 dark:text-gray-200">{formatScore(eFinalVal, decimals) || '-'}</span></span>
          <span>ND <span className="font-bold text-gray-800 dark:text-gray-200">{formatNatural(ds.nd ?? 0)}</span></span>
          {bonus > 0 && <span className="text-success font-bold">{formatBonus(bonus)}</span>}
          <span className="ml-auto text-primary dark:text-accent font-bold text-sm">{formatScore(finalVal, FINAL_SCORE_DECIMALS) || '-'}</span>
        </div>
      )}
    </div>
  );
}

export default function TrialJudgePage() {
  const { sessionId, athlete, apparatus } = useParams<{
    sessionId: string;
    athlete: string;
    apparatus: string;
  }>();
  const navigate = useNavigate();
  const session = useLiveQuery(async () => (sessionId && await db.sessions.get(sessionId)) || null, [sessionId]);
  const [showListPanel, setShowListPanel] = useState(false);
  const [showRanking, setShowRanking] = useState(false);
  const [listApparatus, setListApparatus] = useState<Apparatus>('FX');
  const [listQuery, setListQuery] = useState('');
  const { sheetRef, busy, run } = useSheetPageAction();
  const {
    removing, dropping, notice, remove, closeNotice, clip, arriving, pasteRevision, copy, cut, paste, undoPaste,
    sheetRevision, removeRecords, undoRemove,
  } = useTrialSheets(run);
  const selection = useSheetSelection();
  // 貼り付けで名簿に足した選手。session に反映される前でも開けるようにする
  const [addedAthletes, setAddedAthletes] = useState<string[]>([]);
  const data = useSessionScores(showListPanel ? sessionId : undefined);

  const athleteName = athlete ?? '';
  const currentApparatus = (apparatus?.toUpperCase() ?? 'FX') as Apparatus;

  // 用紙は「種目:選手名」で表す
  const visitable = !!session?.athletes.includes(athleteName) && !!APPARATUS_MAP[currentApparatus];
  const history = useSheetHistory(visitable ? `${currentApparatus}:${athleteName}` : null, {
    resetKey: sessionId ?? '',
    keepAs: sessionId,
    isValid: sheet => !!session?.athletes.includes(sheet.slice(sheet.indexOf(':') + 1)),
  });

  // 現在の listApparatus の選手一覧（決定点で順位付け）
  const listRows = useMemo(() => {
    if (!session) return [];
    const rows = session.athletes.map(name => {
      const e = data?.byAthlete.get(name)?.get(listApparatus);
      return { name, entry: e, score: e?.final };
    });
    return rankBy(rows, r => r.score);
  }, [data, session, listApparatus]);

  // 選手名での絞り込み。順位は全体で付けたものをそのまま残す
  const visibleListRows = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    if (!q) return listRows;
    return listRows.filter(r => r.item.name.toLowerCase().includes(q));
  }, [listRows, listQuery]);

  if (session === null) return <MissingSession />;
  if (!session || session.id !== sessionId || !sessionId) return null;
  // 一覧に無い選手や種目のまま採点すると、どこからも開けない記録ができてしまう
  if (!APPARATUS_MAP[currentApparatus] || !(session.athletes.includes(athleteName) || addedAthletes.includes(athleteName))) {
    return <Navigate to={`/trial/${sessionId}`} replace />;
  }

  const recordId = trialRecordId(sessionId, athleteName, currentApparatus);

  const handleApparatusChange = (a: Apparatus) => {
    navigate(`/trial/${sessionId}/judge/${encodeURIComponent(athleteName)}/${a}`, { replace: true });
  };

  const jumpTo = (name: string, a: Apparatus) => run(() => {
    setShowListPanel(false);
    navigate(`/trial/${sessionId}/judge/${encodeURIComponent(name)}/${a}`, { replace: true });
  });

  const openVisited = (sheet: string) => {
    const at = sheet.indexOf(':');
    return jumpTo(sheet.slice(at + 1), sheet.slice(0, at) as Apparatus);
  };

  // 試技会では選手と種目の枠は残り、記録だけが消えて白紙に戻る
  const deleteSheet = () => {
    const label = `「${athleteName}」の ${currentApparatus}`;
    if (!window.confirm(`${label}の採点を削除しますか？`)) return;
    return run(() => remove(`${label}の採点を削除しました`, () => removeRecords([recordId])));
  };

  const open = (sheet: Pick<MemoRecord, 'athleteName' | 'apparatus'>) =>
    navigate(`/trial/${sessionId}/judge/${encodeURIComponent(sheet.athleteName)}/${sheet.apparatus}`, { replace: true });
  const reopenCurrent = () => open({ athleteName, apparatus: currentApparatus });

  const thisSheet = trialSheet(sessionId, athleteName, currentApparatus);
  const pasteHere = () => paste(sessionId, held => planPasteHere(session, held, {
    id: recordId, sessionId, athleteName, apparatus: currentApparatus, pageNumber: 0,
  }), { open: () => {}, undone: reopenCurrent });
  const pasteAll = () => {
    if (blockedByOtherPane(sessionId)) return;
    return paste(sessionId, held => planTrialSheets(session, held), {
      open: ({ records, athletes }) => {
        setAddedAthletes(athletes);
        setShowListPanel(false);
        if (records.length > 0) open(records[0]);
      },
      undone: reopenCurrent,
    });
  };

  // 一覧での選択。種目を切り替えても選んだままにできる
  const selectableIds = new Set((data?.scored ?? []).filter(e => hasMemoContent(e.record)).map(e => e.record.id));
  const selectedSheets = trialSheetsOf(sessionId, session.athletes).filter(sheet => selection.has(sheet.recordId));
  const leaveList = () => setShowListPanel(false);
  const cutSelected = () => {
    if (blockedByOtherPane(sessionId)) return;
    const ids = selectedSheets.map(sheet => sheet.recordId);
    return cut(selectedSheets, () => removeRecords(ids), { animate: ids.includes(recordId), leaveList });
  };

  // 種目はそのままに、登録順で前後の選手へ移動する。
  // 名前変更などで一覧に無い選手を開いている場合は -1 になり、前後とも無効。
  const athleteIndex = session.athletes.indexOf(athleteName);
  const athleteCount = session.athletes.length;
  const canGoPrevAthlete = athleteIndex > 0;
  const canGoNextAthlete = athleteIndex >= 0 && athleteIndex < athleteCount - 1;
  const goPrevAthlete = () => {
    if (canGoPrevAthlete) jumpTo(session.athletes[athleteIndex - 1], currentApparatus);
  };
  const goNextAthlete = () => {
    if (canGoNextAthlete) jumpTo(session.athletes[athleteIndex + 1], currentApparatus);
  };
  const openListPanel = () => run(() => {
    setListApparatus(currentApparatus);
    setListQuery('');
    selection.stop();
    setShowListPanel(true);
  });

  const toolbarExtra = (
    <>
      <div className="w-px h-4 bg-gray-300" />
      {/* 選手送り（現在の種目のまま移動） */}
      <button onClick={goPrevAthlete} disabled={!canGoPrevAthlete}
        title="前の選手"
        aria-label="前の選手"
        className="px-3 py-1 rounded-lg text-base font-bold bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px] hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300">
        ◀
      </button>
      <button onClick={openListPanel}
        title="選手一覧を開く"
        className="text-xs text-gray-600 dark:text-gray-300 font-mono min-w-[44px] text-center
                   hover:bg-gray-200 dark:hover:bg-gray-600 rounded px-1 py-0.5 min-h-[28px]">
        {athleteIndex >= 0 ? athleteIndex + 1 : '-'} / {athleteCount}
      </button>
      <button onClick={goNextAthlete} disabled={!canGoNextAthlete}
        title="次の選手"
        aria-label="次の選手"
        className="px-3 py-1 rounded-lg text-base font-bold bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 disabled:opacity-30 min-h-[44px] min-w-[44px] hover:bg-gray-200 dark:hover:bg-gray-600 active:bg-gray-300">
        ▶
      </button>
      <div className="w-px h-4 bg-gray-300" />
      <button onClick={openListPanel}
        title="一覧を表示"
        className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold min-h-[44px]
                   bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
        <span className="toolbar-label">📋</span>
        <span>一覧</span>
      </button>
      <button onClick={() => run(() => setShowRanking(true))}
        title="ランキングを表示" aria-label="順位"
        className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold min-h-[44px]
                   bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600">
        <span>🏆</span>
        <span className="toolbar-label">順位</span>
      </button>
    </>
  );

  return (
    <div className="relative h-full" inert={busy}>
      <div className={`h-full ${dropping ? 'sheet-removing' : arriving ? 'sheet-arriving' : ''}`} inert={showListPanel || showRanking}>
        <SheetGate recordId={recordId} onOpenList={openListPanel} onHome={() => navigate('/')}>
          <JudgeSheet
            key={`${sheetRevision}:${pasteRevision}`}
            ref={sheetRef}
            apparatus={currentApparatus}
            eJudgeCount={session.eJudgeCount}
            recordId={recordId}
            sessionId={sessionId}
            sessionName={session.name}
            mode="trial"
            athleteName={athleteName}
            pageNumber={0}
            showApparatusTabs={true}
            onApparatusChange={handleApparatusChange}
            onRoster={() => navigate(`/trial/${sessionId}?${new URLSearchParams({ athlete: athleteName })}`)}
            onHistoryBack={history.previous === undefined ? undefined : () => openVisited(history.previous)}
            onHistoryForward={history.next === undefined ? undefined : () => openVisited(history.next)}
            onDelete={deleteSheet}
            clipboard={{
              clip, onCopy: () => copy([thisSheet]), onCut: () => cut([thisSheet], () => removeRecords([recordId]), { animate: true }),
              onPasteHere: pasteHere, onPasteAll: pasteAll, pasteAllLabel: '元の選手名で貼り付け',
            }}
            suppressSave={removing}
            onHome={() => navigate('/')}
            toolbarExtra={toolbarExtra}
          />
        </SheetGate>
      </div>
      <SheetNotice notice={showListPanel || showRanking ? null : notice}
        onUndo={{ removed: () => undoRemove(open), pasted: undoPaste }} onClose={closeNotice} />

      {showListPanel && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center overlay-inset"
             onClick={() => setShowListPanel(false)}>
          <div onClick={e => e.stopPropagation()}
               className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-6xl max-h-full flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3 shrink-0 flex-wrap">
              <h3 className="font-bold text-primary dark:text-accent text-base shrink-0">選手一覧</h3>
              <div className="flex gap-1 flex-wrap">
                {APPARATUS_LIST.map(a => (
                  <button key={a.code} onClick={() => setListApparatus(a.code)}
                    className={`px-2.5 py-1.5 rounded text-xs font-bold min-h-[36px] ${
                      listApparatus === a.code
                        ? 'bg-accent text-white'
                        : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                    }`}>
                    {a.code}
                  </button>
                ))}
              </div>
              <input
                value={listQuery}
                onChange={e => setListQuery(e.target.value)}
                placeholder="選手名で検索"
                className="w-40 px-2.5 py-1.5 min-h-[36px] rounded-lg text-sm
                           bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200
                           border border-gray-300 dark:border-gray-600
                           focus:outline-none focus:border-accent"
              />
              {listQuery && (
                <button onClick={() => setListQuery('')}
                  className="px-2 py-1.5 min-h-[36px] text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 shrink-0">
                  クリア
                </button>
              )}
              <SelectionHeaderButtons selection={selection} clip={clip} canSelect={selectableIds.size > 0} onPaste={pasteAll} />
              <button onClick={() => { setShowListPanel(false); setShowRanking(true); }}
                className="ml-auto flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold min-h-[36px]
                           bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600
                           text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 shrink-0">
                <span>🏆</span>順位表
              </button>
              <button onClick={() => setShowListPanel(false)}
                className="text-gray-400 hover:text-gray-600 text-xl min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0">
                ×
              </button>
            </div>
            <div className="px-5 py-1.5 text-xs text-gray-500 dark:text-gray-400 shrink-0 border-b border-gray-100 dark:border-gray-700/50">
              {APPARATUS_MAP[listApparatus].name}（{listApparatus}） / {
                listQuery.trim() ? `${visibleListRows.length} 名（全 ${listRows.length} 名）` : `${listRows.length} 名`
              }
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {/* スコアはパネルを開いてから読み込むため、読み込み前は空のサムネが登録順に並び、
                  読み込み後に順位順へ並び替わってしまう。誤タップを防ぐため読み込み完了まで待つ */}
              {!data ? (
                <div role="status" className="text-center text-sm text-gray-400 py-8">読み込み中…</div>
              ) : visibleListRows.length === 0 ? (
                <div className="text-center text-sm text-gray-400 italic py-8">
                  {listQuery.trim() ? '該当する選手がいません' : '選手が登録されていません'}
                </div>
              ) : (
                <div className="grid gap-3"
                  style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${THUMB_W + 12}px), 1fr))` }}>
                  {visibleListRows.map(r => {
                    const isActive = r.item.name === athleteName && listApparatus === currentApparatus;
                    const id = trialRecordId(sessionId, r.item.name, listApparatus);
                    return (
                      <ThumbCard
                        key={r.item.name}
                        rec={r.item.entry?.record}
                        apparatus={listApparatus}
                        athleteName={r.item.name}
                        eJudgeCount={session.eJudgeCount}
                        isActive={isActive}
                        rank={r.rank}
                        mark={selection.mark(id, selectableIds.has(id))}
                        onClick={() => {
                          if (!selection.selecting) void jumpTo(r.item.name, listApparatus);
                          else if (selectableIds.has(id)) selection.toggle(id);
                        }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
            <SelectionBar selection={selection}
              visibleIds={visibleListRows.map(r => trialRecordId(sessionId, r.item.name, listApparatus)).filter(id => selectableIds.has(id))}
              onCopy={() => copy(selectedSheets, leaveList)} onCut={cutSelected} />
          </div>
        </div>
      )}

      {showRanking && (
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
