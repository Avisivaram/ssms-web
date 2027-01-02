import { create } from 'zustand';

type Theme = 'light' | 'dark';
const storageKey = 'ssms-web-theme';

function initialTheme(): Theme {
  try {
    return localStorage.getItem(storageKey) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

const theme = initialTheme();
document.documentElement.dataset.theme = theme;

export const useThemeStore = create<{
  theme: Theme;
  toggleTheme: () => void;
}>((set, get) => ({
  theme,
  toggleTheme() {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    set({ theme: next });
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The current theme still works when browser storage is unavailable.
    }
  },
}));
