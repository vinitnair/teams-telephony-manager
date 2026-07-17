import { useEffect, useState } from 'react';

/**
 * Small localStorage-backed state helper for filter/session preferences.
 */
export function usePersistentState<T>(key: string, defaultValue: T) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === 'undefined') {
      return defaultValue;
    }

    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        return defaultValue;
      }
      return JSON.parse(raw) as T;
    } catch {
      return defaultValue;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage errors (private mode / quota) and keep in-memory state.
    }
  }, [key, value]);

  return [value, setValue] as const;
}
