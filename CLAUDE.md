# CLAUDE.md — MAG Judge Memo App

## プロジェクト概要
体操競技男子（MAG）審判向けの採点メモ PWA アプリ。
iPad + Apple Pencil での利用を想定。完全オフライン動作。
GitHub Pages にデプロイ: https://kaito-imadu.github.io/MAG-judge-memo/

## 技術スタック
- React 19 / TypeScript 5.9 (strict) / Vite 8
- Tailwind CSS 4（`@tailwindcss/vite` プラグイン）
- Dexie.js 4（IndexedDB ラッパー）
- React Router v7（HashRouter — GitHub Pages 対応）
- HTML5 Canvas + Pointer Events API + `getCoalescedEvents()`（手書きメモ）
- vite-plugin-pwa（Workbox による SW 生成・precache）

## デプロイ
- GitHub Actions → GitHub Pages（`.github/workflows/deploy.yml`）
- `main` ブランチへの push で自動デプロイ
- `vite.config.ts` の `base: '/MAG-judge-memo/'` でサブパス対応

## ビルド・開発コマンド
```bash
npm run dev        # 開発サーバー (http://localhost:5173)
npm run build      # プロダクションビルド (dist/)
npm run preview    # ビルドプレビュー
npx tsc --noEmit   # 型チェック
npm run lint       # ESLint
node scripts/generate-icons.mjs  # PWAアイコン再生成
```

## アーキテクチャ
- **サーバーレス**: バックエンド・外部APIは一切不要
- **全データはIndexedDB**: セッション・採点メモ（ストロークデータ）・ローテーション すべてローカル保存
- **バックアップ**: 設定から全セッションを JSON に書き出し・読み込み（`utils/backup.ts`）。MemoRecord などに項目を足したら、読み込み時の検査と日付の復元も確認する
- **PWA**: vite-plugin-pwa (Workbox) で静的アセットを precache、Google Fonts を CacheFirst キャッシュ
- **ルーティング**: HashRouter（GitHub Pages の SPA 制約に対応）
- **セッションベース**: 試技会モード（選手×種目）・大会モード（種目固定×ローテーション×ページ制）・個別モード（種目×ページ）の3モード
- **大会モードの団体機能**: ローテーション単位で選手を一括登録し、団体名を付与すると団体ランキング集計の対象になる

## ディレクトリ構成
```
src/
├── main.tsx              # エントリーポイント + Service Worker 登録
├── App.tsx               # ルーティング定義 (HashRouter)
├── index.css             # Tailwind エントリー + テーマ変数
├── pages/
│   ├── EntryPage.tsx     # モード選択・セッション作成・再開・過去セッション検索/絞り込み
│   ├── EntryPage.css     # ホーム画面専用のスタイル（例外的にカスタムCSS）
│   ├── TrialPage.tsx     # 試技会モード（選手一覧 + 順位バッジ + 種目ダッシュボード + SNS共有）
│   ├── TrialJudgePage.tsx # 試技会 採点画面ラッパー
│   ├── CompetitionPage.tsx # 大会モード（ローテ単位選手登録 + 団体バッジ + サムネ一覧）
│   └── IndividualPage.tsx # 個別モード（種目タブ + ページナビ）
├── components/
│   ├── JudgeSheet.tsx    # メイン採点コンポーネント（2層Canvas + ツールバー + ScoreInputBar）
│   ├── ScoreInputBar.tsx # Canvas下部の薄型2段デジタルスコア入力バー
│   ├── ScoreNumpad.tsx   # セルタップ時の専用テンキー（押した欄だけを入力する）
│   ├── NDItemPanel.tsx   # ND 欄のテンキー横に出す ND 項目（ゆか・つり輪・跳馬）
│   ├── SplitView.tsx     # 2画面表示の親（同じアプリを iframe で2つ並べる）
│   ├── SheetGate.tsx     # 2画面表示で、同じ用紙を両方で開かせない
│   ├── SheetListScreen.tsx # 用紙の一覧の画面（3モード共通、全画面。採点画面は裏に残す）と切り替えボタン
│   ├── SheetSelection.tsx # 一覧で複数の用紙を選ぶときの印・ボタン・下の操作欄
│   ├── PasteTeamModal.tsx # 大会モードで貼り付けるとき、入れる団体を選ぶ
│   ├── SheetNotice.tsx   # 削除・切り取り・コピー・貼り付け直後の知らせ（取り消す）
│   ├── SheetThumbnail.tsx # 一覧のサムネイル（3モード共通）
│   ├── RankingModal.tsx  # 試技会(AA/種目別)・大会(個人/団体)のランキングモーダル
│   ├── StatsModal.tsx    # 統計グラフ（RankingModal から遅延読み込み）
│   ├── AddRotationModal.tsx # 大会モードのローテ一括登録（選手名+団体トグル）
│   ├── EditRosterModal.tsx # 大会モードの全選手の編集（ローテをまたぐ並べ替え・追加・削除・改名・団体名）
│   ├── SettingsModal.tsx # 全体設定モーダル
│   ├── BackupSettings.tsx # 設定内のバックアップ欄
│   ├── NoticeScreen.tsx  # 白い画面の代わりに出す案内（main.tsx のエラー時にも使う）
│   └── MissingSession.tsx # セッションが見つからないとき
├── hooks/
│   ├── useSessionScores.ts # Dexie useLiveQuery でセッション内全スコア取得＋順位付け＋団体集計
│   ├── useSheetPageAction.ts # ページ移動・一覧表示の前に JudgeSheet の保存完了を待つ
│   ├── useSheetNotice.ts # 採点画面の下に出す知らせと、用紙が消える動き
│   ├── useSheetClipboard.ts # 用紙のコピー・切り取り・貼り付け（3モード共通）
│   ├── useTrialSheets.ts # 試技会モードの用紙の削除・切り取り・取り消し（名簿の画面と採点画面）
│   ├── useSheetSelection.ts # 一覧で選んだ用紙
│   ├── useDragSort.ts    # つまみでの並べ替え（端での自動スクロールつき）
│   ├── useSheetHistory.ts # 見た用紙の履歴（ツールバーの「戻る」「進む」）
│   ├── useWakeLock.ts    # 採点中の消灯防止（Screen Wake Lock）
│   ├── useScrollToActive.ts # 一覧を開いたとき採点中のカードを表示
│   └── useThemeColor.ts  # 画面ごとに theme-color meta（iOS ステータスバー色）を切替
├── db/
│   └── database.ts       # Dexie DB定義 (sessions, memoRecords, rotations)
├── types/
│   └── index.ts          # 全型定義 (DigitalScores 含む)
├── constants/
│   ├── apparatus.ts      # 6種目定義
│   └── deductions.ts     # 用紙の ND チェックリスト + ND の項目と値
└── utils/
    ├── scoreCalc.ts      # E決定 / 決定点 の計算ロジック
    ├── memoPages.ts      # 大会・個別モードのページ削除/取り消し（ローテ名簿も更新）
    ├── roster.ts         # 大会モードの全選手の並びの読み込みと、ページ番号の振り直し
    ├── sheetClipboard.ts # 用紙の控え（clipboard テーブルに1回ぶん、複数枚）
    ├── sheetPaste.ts     # 貼り付け先ごとの記録・ローテ・名簿の組み立てと、保存・取り消し
    ├── memoContent.ts    # 記入済み判定（手書き or デジタルスコア）
    ├── appearance.ts     # 画面の配色（白 / 端末に合わせる）を data-theme に反映
    ├── appUpdate.ts      # Service Worker 登録と、ホーム画面でだけ行う更新の切り替え
    ├── releaseNotes.ts   # 更新後の最初の起動で出す変更点（CHANGELOG.md を読む）
    ├── sessionCaption.ts # 採点画面と一覧に出す「セッション名 日付」
    ├── splitView.ts      # 2画面表示の状態、親子の連絡、もう一方の画面が開いているセッションの確認
    ├── settings.ts       # 全体設定 (penWidth, autoHorizontalLine, fxDefaultHorizontalLines 等)
    ├── renderSheet.ts    # テンプレート描画の共通ロジック（画面とエクスポートで共有）
    ├── exportSheet.ts    # PNG画像エクスポート（6種目合成）+ Web Share API 共有
    ├── exportRanking.ts  # ランキングPNGエクスポート（AA / 種目別 / 団体）
    ├── exportCsv.ts      # 得点の CSV 書き出し（1人1種目で1行）
    ├── share.ts          # 書き出しの共通処理（共有シート・ファイル名・日付・Canvas の上限と解放）
    ├── backup.ts         # 全記録の書き出し・読み込み、storage.persist
    ├── trialAthletes.ts  # 試技会モードの recordId・選手名変更・並べ替え
    ├── vaultView.ts      # 跳馬の背景画像の向き・大きさの既定値
    ├── exportStats.ts / charts.ts / stats.ts # 統計グラフの描画と集計
```

## DB スキーマ (Dexie v7)
```typescript
sessions: 'id, date, mode'
// Session: { id, name, date, mode('trial'|'competition'|'individual'),
//            judgeMode('D'|'E'|'D/E'), eJudgeCount(0..6。0 は個別モードの「なし」で E決定を直接入力), apparatus?, athletes[],
//            teamScoring?: TeamScoring }  // v5: 大会モード団体スコア設定
// TeamScoring: { topN: number }            // 上位N合計 (1〜10)

memoRecords: 'id, sessionId, apparatus, [sessionId+apparatus], [sessionId+pageNumber]'
// MemoRecord: {
//   id, sessionId, athleteName, apparatus, pageNumber,
//   strokes: StrokeData[], lines?,
//   canvasW?, canvasH?,               // 書いたときの用紙の大きさ（strokes はこの座標）
//   vaultView?: { flip, scale },      // 跳馬のみ。背景画像の向きと大きさ
//   digitalScores?: DigitalScores,    // v4 新規
//   digitalAthleteName?: string,      // v4 新規（大会モード用）
//   rotationId?: string,              // v5 新規（紐付くローテーション）
//   updatedAt,
// }

rotations: 'id, sessionId, [sessionId+order]'  // v5 新規
// Rotation: {
//   id, sessionId,
//   order: number,                    // セッション内の追加順
//   athletes: string[],               // 一括登録は1〜10名。編集では上限なし
//   teamName?: string,                // 団体登録ONのときのみ
//   startPage: number,                // このローテの先頭ページ番号
//   createdAt: Date,
// }

clipboard: 'id'  // v6 新規。コピー・切り取りした用紙の控え（1回ぶん。バックアップには含めない）
// SheetClip: { id, items: { record: MemoRecord, name, label }[], label, cut }  // cut: 切り取ったまま未貼り付け。ここにしか残っていない

// DigitalScores: {
//   d?, e: (number|undefined)[], nd?,
//   ndItems?: Record<string, number>,  // 選んだ ND 項目 → 回数。nd はその合計を含む。手入力で消える
//   bonus: boolean,                    // 加点フラグ
//   bonusValue?: number,               // 加点値（未指定なら +0.1）
//   eFinalManual?, finalManual?,       // 自動計算の手動上書き
// }
```

## ルーティング
```
/                           → EntryPage（モード選択・セッション管理）
/trial/:sessionId           → TrialPage（選手×種目ダッシュボード + 順位バッジ）
/trial/:sessionId/judge/:athlete/:apparatus → TrialJudgePage（採点画面）
/competition/:sessionId     → CompetitionPage（ページ制採点 + デジタル選手名）
/individual/:sessionId      → IndividualPage（個別モード・ページ制）
```

## 対応種目（全6種目）
| 種目 | コード | 種目固有ND |
|------|--------|-----------|
| ゆか（Floor Exercise） | FX | ライン減点・タイム減点（70秒）・構成 6 項目 |
| あん馬（Pommel Horse） | PH | なし |
| つり輪（Still Rings） | SR | 振動倒立技なし |
| 跳馬（Vault） | VT | ライン減点・助走の超過とやり直し |
| 平行棒（Parallel Bars） | PB | なし |
| 鉄棒（Horizontal Bar） | HB | なし |

## 採点構造
決定点（Final Score）= Dスコア + E決定 − ND + 加点（D が未入力なら 0 として計算。D スコアの無い 10 点満点の試合用。E決定が無ければ決定点も出さない）
- Dスコア = 難度値(DV) + 組み合わせ加点(CV) + エレメントグループ(EG)
- Eスコア = 10.000 − 減点合計
- E決定（`src/utils/scoreCalc.ts`）= 入力済みのE点の件数に応じた集計（設定人数ではない）
  - 1〜3件: 全員平均
  - 4〜6件: 高低カット平均（最高1・最低1除外）
  - 件数にかかわらず小数第4位以下を切り捨て、第3位まで表示（`E_FINAL_DECIMALS`）。採点規則 2025-2028 第6.2条に合わせており、四捨五入ではない
- ND = 種目固有のニュートラルディダクション。項目と値は `constants/deductions.ts` の `ND_RULES`（採点規則 2025-2028 第10.3条・第12.3条・第13.3条、情報33号）
- 加点 = ON/OFFトグル。既定は +0.1、⋯ から任意の値に変更可。あん馬には適用しない

## E審判の減点値
| 区分 | 減点値 |
|------|--------|
| 小欠点 | -0.1 |
| 中欠点 | -0.3 |
| 大欠点 | -0.5 |
| 転倒 / 落下 | -1.0 |

## 大会モードのローテーション / 団体機能
- **ローテーション**: 試合で回ってくる選手グループ（1〜10名）を1単位として登録。`Rotation` テーブル
- **作成手段**:
  - `+ ローテ追加`: 改行区切りで複数名を一括入力 → N枚のメモページを自動生成
  - `+ 次の選手`: 最後のページでだけ出て、空ページを1枚追加（ローテ未登録扱い）。途中のページでは「次 選手名」になり、次へ進む
- **編集**: 一覧の `✎ 選手・順番を編集` で `EditRosterModal` を開く。全選手をページ順に1つの並びで出し、ローテは区切りの行で表す。選手は動かした先の区切りのローテに入る（人数の上限は設けない）。保存時に全ページの番号と `startPage` を振り直し、採点メモは選手と一緒に動く。選手のいなくなったローテは消える（`utils/roster.ts`）
- **団体登録**: ローテ追加モーダル内のトグルでON。団体名をセットすると、そのローテのメンバーが団体ランキング集計対象になる
- **団体スコア計算**: セッション作成時に「採用人数 N (1〜10)」か「団体なし」（`teamScoring` を持たない。団体の登録欄を出さない）を指定。各団体の **上位N人の決定点合計** （メトリック切替で D / E決定 / 平均 にも対応）
- **同名団体**: 別ローテで同じ団体名（前後空白除く）を入れると、団体ランキングでは同一チームに合算される（メンバーを連結して上位N人を採用）
- **人数不足**: メンバー数 < N の団体は参考表示（順位なし）
- **rotationId 保持**: `JudgeSheet` の自動保存は `db.memoRecords.put()` で全フィールド上書きするため、`rotationId` を props で受け取り保存時に保持する必要がある。フォールバックとして `Rotation.startPage` 範囲でも紐付け解決する

## 2画面表示
- ホームの「2画面で開く」で `SplitView` が同じアプリを `?pane=1` / `?pane=2` の iframe で並べる。ホーム画面に追加したアプリは窓を2つ持てず、Safari とは保存領域が別になるため、アプリの中で分ける
- 閉じるのは各画面のホームから。残った画面は読み込み直さない（ストップウォッチと取り消し履歴を保つ）。残りもホームに戻ると通常の1画面になる
- **同じ用紙は片方だけ**: `JudgeSheet` は用紙を丸ごと上書きするので、採点画面は必ず `SheetGate`（Web Locks）で包む
- **番号や名前の付け替え・削除の前に `blockedByOtherPane(sessionId)` を呼ぶ**: もう一方が同じセッションを開いている間は行わない
- Service Worker の更新は親だけが行い、2画面表示の間は切り替えない
- 画面の端の余白は `--app-top-inset` / `--app-bottom-inset` を使う（`env()` を直接使うと2画面表示で二重になる）

## UI/UX 原則
1. iPad Landscape（横向き）メインレイアウト
2. Canvas はメモ用、スコアはCanvas下部の `ScoreInputBar`（薄型2段）でデジタル入力
3. タッチターゲット 44px 以上（競技中の素早い操作）
4. 配色は既定で白。設定「端末に合わせる」のときだけ `<html data-theme="dark">` でダーク（`dark:` は `@custom-variant` で data-theme に対応）。採点用紙は常に白地
5. Apple Pencil のパームリジェクション対応（`pointerType` で pen/touch を分離）
6. 数値入力は `ScoreNumpad`（`<dialog>` の専用テンキー）でセルタップ → ポップアップ。押すたびに値を反映し、「閉じる」/背景タップで終了。1回に入力するのは押した欄だけで、次の欄へ自動で進めたり、テンキーに他の欄を並べたりしない（利用者の希望）。既存値がある欄は最初の入力で置き換え。「.」キーあり（決定点は 1 の後に「.」で1点台、数字で10点台）

## カラーテーマ（`src/index.css` @theme）
- Primary: `#1B4F72`（ダークブルー）
- Accent: `#2E86C1`（ブルー）
- Success: `#27AE60`（グリーン）
- Danger: `#E74C3C`（レッド）
- Background: `#F8F9FA`（Light）/ `#1A1A2E`（Dark）

## Canvas 手書きメモ実装ルール
- **ネイティブ DOM イベント**（`addEventListener`、React synthetic events は使わない）
- `activePointerId` で描画中のポインターを追跡（タッチ干渉防止）
- `getCoalescedEvents()` で Apple Pencil の高頻度入力（120-240Hz）を全取得
- `requestAnimationFrame` で直線モード描画を最適化
- `pointerType === 'pen'` で Apple Pencil 判別
- CSS: `touch-action: none; user-select: none;`（Canvas と親 div 両方に設定）
- ペン色: 黒・赤・青（3色切替）、消しゴム・Undo/Redo・クリア
- 座標: strokes / lines は「用紙」の座標（`paperRef`）。画面には `viewScale` を掛けて表示し、ポインター位置は逆算する。画面の大きさで用紙を作り直さない
- 筆記中と、ペンを離して 0.8 秒までは、指のジェスチャー（undo・消しゴム）を受け付けない
- 保存: StrokeData（座標配列）を IndexedDB に保存（書き終わりから0.5秒、書き続けている間も3秒ごと + 画面離脱・ページ移動・アプリ非表示時に即時保存。読み込み完了前は保存しない）

## PWA 設定
- `vite.config.ts` で `VitePWA({ registerType: 'prompt' })` を設定
- Workbox: 静的アセット precache + Google Fonts CacheFirst キャッシュ
- `index.html`: Apple メタタグ（`apple-mobile-web-app-capable`, `black-translucent`, `apple-touch-icon`）
- `src/utils/appUpdate.ts`: Service Worker の登録と更新。新しい版は裏で取得し、ホーム画面にいるときだけ切り替える（採点中に再読み込みするとタイマーと書きかけの線が消えるため）
- アイコン: `public/icon-192x192.png`, `public/icon-512x512.png`（`scripts/generate-icons.mjs` で生成）
- マニフェスト: `display: standalone`, `orientation: landscape`

## コーディングルール
- TypeScript strict モード
- 関数コンポーネント + Hooks のみ
- 状態管理: ローカル state + Dexie `useLiveQuery`
- 書き出しは必ず `utils/share.ts` を通す（共有のキャンセルでダウンロードしない、日付は端末の時刻）
- CSS: Tailwind ユーティリティクラスが基本（カスタムCSSは index.css の共通クラスと EntryPage.css のみ）
- 日本語UIテキストはハードコード可（i18n不要）
- コミット規約: `feat:` / `fix:` / `refactor:` / `style:` / `docs:` / `chore:`
- **バージョン更新**: 変更をmergeするたびに `package.json` の `version` を更新すること。規模に応じてメジャー/マイナー/パッチを判断（新機能=マイナー、バグ修正=パッチ）
- **更新履歴とタグ**: 版を上げたら `CHANGELOG.md` の先頭に、利用者から見た変更点を `- ` の行で書く（更新後のホームにそのまま出る）。タグ（`v2.31.0` の形）は、公開のあとに GitHub Actions が `scripts/tag-releases.sh` で自動で付けるので、手では付けない
