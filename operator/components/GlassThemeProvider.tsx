'use client';

import { useEffect } from 'react';
import { applyGlassConfig, loadGlassConfig } from '@/lib/glass-config';

export default function GlassThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyGlassConfig(loadGlassConfig());
    let active = true;
    fetch('/api/monitoring', { cache: 'no-store' })
      .then(async (res) => (res.ok ? res.json() : null))
      .then((data: { mood?: { state?: string } } | null) => {
        if (!active) return;
        if (data?.mood?.state) {
          document.documentElement.dataset.viraMood = data.mood.state;
        }
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  return <>{children}</>;
}
