export type GlassThemeMode = 'apple-glass' | 'apple-glass-dark' | 'classic' | 'midnight' | 'paper';
export type GlassWallpaper = 'aurora' | 'mojave' | 'obsidian' | 'minimal';

export interface GlassConfig {
  mode: GlassThemeMode;
  wallpaper: GlassWallpaper;
  blur: number;          // px (0 - 40)
  opacity: number;       // 0.30 - 0.95
  saturation: number;    // % (100 - 220)
  radius: number;        // px (8 - 28)
  specularRim: boolean;  // Apple 1px inner top highlight
}

export const GLASS_STORAGE_KEY = 'vira-glass-config-v1';

export const DEFAULT_GLASS_CONFIG: GlassConfig = {
  mode: 'apple-glass',
  wallpaper: 'aurora',
  blur: 22,
  opacity: 0.64,
  saturation: 185,
  radius: 20,
  specularRim: true,
};

export function isGlassMode(mode: GlassThemeMode): boolean {
  return mode === 'apple-glass' || mode === 'apple-glass-dark';
}

export function loadGlassConfig(): GlassConfig {
  if (typeof window === 'undefined') return DEFAULT_GLASS_CONFIG;
  try {
    const raw = window.localStorage.getItem(GLASS_STORAGE_KEY);
    if (!raw) return DEFAULT_GLASS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<GlassConfig>;
    return {
      mode: parsed.mode ?? DEFAULT_GLASS_CONFIG.mode,
      wallpaper: parsed.wallpaper ?? DEFAULT_GLASS_CONFIG.wallpaper,
      blur: typeof parsed.blur === 'number' ? Math.min(40, Math.max(0, parsed.blur)) : DEFAULT_GLASS_CONFIG.blur,
      opacity: typeof parsed.opacity === 'number' ? Math.min(0.95, Math.max(0.3, parsed.opacity)) : DEFAULT_GLASS_CONFIG.opacity,
      saturation: typeof parsed.saturation === 'number' ? Math.min(220, Math.max(100, parsed.saturation)) : DEFAULT_GLASS_CONFIG.saturation,
      radius: typeof parsed.radius === 'number' ? Math.min(28, Math.max(8, parsed.radius)) : DEFAULT_GLASS_CONFIG.radius,
      specularRim: typeof parsed.specularRim === 'boolean' ? parsed.specularRim : DEFAULT_GLASS_CONFIG.specularRim,
    };
  } catch {
    return DEFAULT_GLASS_CONFIG;
  }
}

export function saveGlassConfig(config: GlassConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GLASS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export function applyGlassConfig(config: GlassConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  if (config.mode === 'classic') {
    root.removeAttribute('data-ui-theme');
  } else {
    root.setAttribute('data-ui-theme', config.mode);
  }
  root.setAttribute('data-glass-wallpaper', config.wallpaper);

  root.style.setProperty('--glass-blur', `${config.blur}px`);
  root.style.setProperty('--glass-alpha', String(config.opacity));
  root.style.setProperty('--glass-header-alpha', String(Math.min(0.92, config.opacity + 0.1)));
  root.style.setProperty('--glass-saturate', `${config.saturation}%`);
  root.style.setProperty('--glass-radius', `${config.radius}px`);
  root.style.setProperty('--glass-specular-alpha', config.specularRim ? '0.78' : '0');
  root.style.setProperty('--glass-border-alpha', config.specularRim ? '0.58' : '0.32');
}
