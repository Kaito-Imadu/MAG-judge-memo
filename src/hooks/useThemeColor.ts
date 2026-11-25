import { useLayoutEffect } from 'react';

export type ThemeColorKey = 'home' | 'brand' | 'toolbar';

// 画面のヘッダーに合わせて、不透明な iOS ステータスバーの背景を揃える。
const DARK_HEADER_COLORS: Record<ThemeColorKey, string> = {
  home: '#1d2b2d',    // .memo-mast の --card
  brand: '#0f172b',   // TrialPage の slate-900
  toolbar: '#1e2939', // JudgeSheet の gray-800
};

export function useThemeColor(key: ThemeColorKey) {
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;
    const root = document.documentElement;
    const apply = () => {
      meta.content = root.dataset.theme === 'dark' ? DARK_HEADER_COLORS[key] : '#ffffff';
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [key]);
}
