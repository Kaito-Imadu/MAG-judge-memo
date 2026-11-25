export type Appearance = 'white' | 'system';

const storageKey = 'mag-appearance';
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

export function readAppearance(): Appearance {
  try {
    return localStorage.getItem(storageKey) === 'system' ? 'system' : 'white';
  } catch {
    return 'white';
  }
}

function renderAppearance(preference: Appearance) {
  const dark = preference === 'system' && systemDark.matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function chooseAppearance(preference: Appearance) {
  renderAppearance(preference);
  try {
    localStorage.setItem(storageKey, preference);
  } catch {
    // 端末への保存が制限されていても、現在の画面には反映する。
  }
}

export function initializeAppearance() {
  const refresh = () => renderAppearance(readAppearance());
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) refresh();
  };
  refresh();
  systemDark.addEventListener('change', refresh);
  window.addEventListener('storage', onStorage);
  return () => {
    systemDark.removeEventListener('change', refresh);
    window.removeEventListener('storage', onStorage);
  };
}
