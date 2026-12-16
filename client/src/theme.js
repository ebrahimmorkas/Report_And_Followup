import { useCallback, useEffect, useState } from 'react';

// Light / dark look, saved per device. index.html applies it before the page draws (no flash).
const KEY = 'theme';

const current = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');

export function useTheme() {
  const [theme, setTheme] = useState(current);

  useEffect(() => {
    const onChange = () => setTheme(current());
    window.addEventListener('theme:changed', onChange);
    return () => window.removeEventListener('theme:changed', onChange);
  }, []);

  const toggle = useCallback(() => {
    const next = current() === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', next === 'dark');
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* private mode: the choice just isn't remembered */
    }
    window.dispatchEvent(new Event('theme:changed'));
  }, []);

  return { theme, toggle };
}
