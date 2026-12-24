// 画像・ファイルの書き出しに共通する処理

/** 端末の時刻での YYYY-MM-DD。toISOString() は UTC なので、日本の朝9時前に前日の日付になる */
export function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const d = date.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** ファイル名に使えない文字を置き換える */
export function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|\s]+/g, '_');
}

// iPad の Safari で描画できる Canvas の面積の上限（約 1,677 万 px）に収める
const MAX_CANVAS_AREA = 16_000_000;

/** 上限を超えない範囲での出力倍率 */
export function safeCanvasScale(w: number, h: number, scale: number): number {
  return Math.min(scale, Math.sqrt(MAX_CANVAS_AREA / (w * h)));
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('画像を作成できませんでした'));
    }, 'image/png');
  });
}

/** 使い終わった Canvas のメモリをすぐに手放す（何十人分も続けて作るとき、iPad の上限に届くのを防ぐ） */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

export async function downloadFiles(files: File[]): Promise<void> {
  for (const [i, file] of files.entries()) {
    // ブラウザの連続ダウンロード制限を避けるため短い間隔を入れる
    if (i > 0) await new Promise(resolve => setTimeout(resolve, 200));
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    // クリック直後に無効化すると保存が始まらないことがある
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/** 共有シートを開く。使えない環境ではダウンロードする。利用者が閉じたときは何もしない */
export async function shareFiles(files: File[], title: string): Promise<void> {
  if (files.length === 0) return;
  if (navigator.share && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      // 画像の作成に時間がかかり、共有の許可が切れた場合などはダウンロードに切り替える
    }
  }
  await downloadFiles(files);
}
