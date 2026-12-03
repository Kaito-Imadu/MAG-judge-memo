import { useLayoutEffect } from 'react';

/**
 * iOS 26 以降のホーム画面 Web App はステータスバーを不透明で描き、その背景に
 * `<meta name="theme-color">` を使う。画面ごとに上端の色が違う（ホーム・試技会の
 * ヘッダーは bg-primary、採点画面のツールバーは gray-100 / gray-800）ため、表示中の
 * 画面に合わせて meta を書き換え、ステータスバーとアプリ上端の継ぎ目を消す。
 * ダークかどうかは OS ではなく <html data-theme>（utils/appearance.ts）で判定する。
 */
export type ThemeColorKey = 'home' | 'brand' | 'toolbar';

const THEME_COLORS: Record<ThemeColorKey, { light: string; dark: string }> = {
  // EntryPage の .memo-mast（--mast: primary）
  home: { light: '#1B4F72', dark: '#1B4F72' },
  // TrialPage の header（bg-primary）
  brand: { light: '#1B4F72', dark: '#1B4F72' },
  // JudgeSheet のツールバー（bg-gray-100 / dark:bg-gray-800）
  toolbar: { light: '#F3F4F6', dark: '#1F2937' },
};

export function useThemeColor(key: ThemeColorKey) {
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;
    const root = document.documentElement;
    const apply = () => {
      meta.content = THEME_COLORS[key][root.dataset.theme === 'dark' ? 'dark' : 'light'];
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [key]);
}
