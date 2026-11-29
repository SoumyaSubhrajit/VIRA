'use client';

import { useEffect } from 'react';
import { applyGlassConfig, loadGlassConfig } from '@/lib/glass-config';

export default function GlassThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyGlassConfig(loadGlassConfig());
  }, []);

  return <>{children}</>;
}
