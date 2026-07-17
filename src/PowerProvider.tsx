import { useEffect, useState, type ReactNode } from 'react';
import { getContext } from '@microsoft/power-apps/app';

const HOST_READY_TIMEOUT_MS = 3000;

export default function PowerProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const markReady = () => {
      if (active) {
        setReady(true);
      }
    };

    getContext()
      .catch(() => undefined)
      .finally(markReady);

    const fallback = setTimeout(markReady, HOST_READY_TIMEOUT_MS);
    return () => {
      active = false;
      clearTimeout(fallback);
    };
  }, []);

  if (!ready) {
    return null;
  }

  return <>{children}</>;
}
