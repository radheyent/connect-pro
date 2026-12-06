// Single source of truth for the app's dark-mode theme (A-F13).
// Previously the same logic lived in two places in DashboardLayout — the
// state initialiser read localStorage 'cp-dark' / the 'dark' class, and a
// second effect re-applied it — with no prefers-color-scheme handling, so
// the flag and the class could disagree and OS theme changes were ignored.
// Every theme read/write in the app must go through these helpers.
//
// Contract (unchanged from before): the choice is persisted under
// localStorage key 'cp-dark' ('1' = dark, '0' = light) and applied as the
// 'dark' class on documentElement, which is what Tailwind's
// `@custom-variant dark (&:is(.dark *))` keys off.

export const THEME_STORAGE_KEY = 'cp-dark';

/** True when the user has explicitly chosen a theme (via the toggle). */
export function hasSavedTheme(): boolean {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * The theme to start with: the saved choice wins; with no saved choice,
 * follow the OS `prefers-color-scheme`; as a last resort keep whatever
 * 'dark' class is already on documentElement.
 */
export function getInitialTheme(): boolean {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Storage unavailable — fall through to OS / class below.
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return true;
  }
  return (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark')
  );
}

/** Apply a theme to the page (toggles the 'dark' class). No persistence. */
export function applyTheme(dark: boolean): void {
  document.documentElement.classList.toggle('dark', dark);
}

/** Apply a theme and persist it as the user's explicit choice. */
export function setTheme(dark: boolean): void {
  applyTheme(dark);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, dark ? '1' : '0');
  } catch {
    // Storage unavailable — the class is still applied for this session.
  }
}

/**
 * Listen for OS theme changes. The callback only fires while the user has
 * no saved choice — once they toggle, their explicit choice wins and OS
 * changes are ignored. Returns an unsubscribe function.
 */
export function onSystemThemeChange(
  callback: (dark: boolean) => void,
): () => void {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = (e: MediaQueryListEvent) => {
    if (!hasSavedTheme()) callback(e.matches);
  };
  mq.addEventListener('change', handler);
  return () => mq.removeEventListener('change', handler);
}
