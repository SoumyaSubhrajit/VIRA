'use client';

import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_GLASS_CONFIG,
  isGlassMode,
  type GlassConfig,
  type GlassThemeMode,
  type GlassWallpaper,
} from '@/lib/glass-config';

interface GlassCustomizerProps {
  config: GlassConfig;
  onChange: (next: GlassConfig) => void;
}

const MODE_OPTIONS: Array<{ id: GlassThemeMode; label: string }> = [
  { id: 'apple-glass', label: 'Glass Light' },
  { id: 'apple-glass-dark', label: 'Glass Dark' },
  { id: 'classic', label: 'Classic' },
  { id: 'midnight', label: 'Midnight' },
  { id: 'paper', label: 'Paper' },
];

const WALLPAPER_OPTIONS: Array<{ id: GlassWallpaper; label: string; swatch: string }> = [
  {
    id: 'aurora',
    label: 'Aurora',
    swatch: 'linear-gradient(135deg, #7DD3FC 0%, #A7F3D0 50%, #C4B5FD 100%)',
  },
  {
    id: 'mojave',
    label: 'Mojave',
    swatch: 'linear-gradient(135deg, #FDBA74 0%, #FB92A0 55%, #A78BFA 100%)',
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    swatch: 'linear-gradient(135deg, #1E293B 0%, #312E81 55%, #065F46 100%)',
  },
  {
    id: 'minimal',
    label: 'Minimal',
    swatch: 'linear-gradient(135deg, #E2E8F0 0%, #F8FAFC 100%)',
  },
];

export default function GlassCustomizer({ config, onChange }: GlassCustomizerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const glassActive = isGlassMode(config.mode);

  const update = <K extends keyof GlassConfig>(key: K, value: GlassConfig[K]) => {
    onChange({ ...config, [key]: value });
  };

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Configure Apple Glassmorphism Appearance"
        style={{
          height: '34px',
          padding: '0 12px',
          borderColor: open ? 'var(--lime)' : undefined,
          color: open ? 'var(--lime)' : undefined,
        }}
      >
        <SlidersHorizontal size={14} />
        <span>Glass UI</span>
      </button>

      {open && (
        <div
          className="glass-surface fade-in"
          role="dialog"
          aria-label="Glassmorphism Appearance Settings"
          style={{
            position: 'absolute',
            top: 'calc(100% + 10px)',
            right: 0,
            width: '320px',
            zIndex: 60,
            background: glassActive ? 'var(--bg-panel)' : 'var(--bg-panel)',
            border: '1px solid var(--border-default)',
            borderRadius: '18px',
            boxShadow: 'var(--panel-shadow-hover)',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem',
          }}
        >
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Sparkles size={14} style={{ color: 'var(--lime)' }} />
              <span
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: '13px',
                  fontWeight: 700,
                  color: 'var(--text-primary)',
                }}
              >
                Appearance &amp; Glass
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close appearance settings"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '2px',
                display: 'flex',
              }}
            >
              <X size={15} />
            </button>
          </div>

          {/* Theme Mode */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Surface Style
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {MODE_OPTIONS.map((opt) => {
                const active = config.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update('mode', opt.id)}
                    style={{
                      padding: '5px 10px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: active ? '1px solid var(--lime)' : '1px solid var(--border-default)',
                      background: active ? 'var(--lime-dim)' : 'var(--bg-inset)',
                      color: active ? 'var(--lime)' : 'var(--text-primary)',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {glassActive && (
            <>
              {/* Ambient Wallpaper */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Ambient Backdrop
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
                  {WALLPAPER_OPTIONS.map((wp) => {
                    const active = config.wallpaper === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => update('wallpaper', wp.id)}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '6px 4px',
                          borderRadius: '10px',
                          border: active ? '1.5px solid var(--lime)' : '1px solid var(--border-default)',
                          background: active ? 'var(--lime-dim)' : 'var(--bg-inset)',
                          cursor: 'pointer',
                        }}
                      >
                        <span
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '50%',
                            background: wp.swatch,
                            border: '1px solid rgba(255,255,255,0.6)',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
                          }}
                        />
                        <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-primary)' }}>
                          {wp.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sliders */}
              <SliderRow
                label="Frosted Blur"
                valueDisplay={`${config.blur}px`}
                min={0}
                max={40}
                step={1}
                value={config.blur}
                onChange={(v) => update('blur', v)}
              />
              <SliderRow
                label="Glass Opacity"
                valueDisplay={`${Math.round(config.opacity * 100)}%`}
                min={30}
                max={95}
                step={1}
                value={Math.round(config.opacity * 100)}
                onChange={(v) => update('opacity', Number((v / 100).toFixed(2)))}
              />
              <SliderRow
                label="Vibrancy / Saturation"
                valueDisplay={`${config.saturation}%`}
                min={100}
                max={220}
                step={5}
                value={config.saturation}
                onChange={(v) => update('saturation', v)}
              />
              <SliderRow
                label="Corner Radius"
                valueDisplay={`${config.radius}px`}
                min={8}
                max={28}
                step={1}
                value={config.radius}
                onChange={(v) => update('radius', v)}
              />

              {/* Specular Rim Toggle */}
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '12px',
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                }}
              >
                <span>Apple Specular Rim Light</span>
                <input
                  type="checkbox"
                  checked={config.specularRim}
                  onChange={(e) => update('specularRim', e.target.checked)}
                  style={{ accentColor: 'var(--lime)', width: '15px', height: '15px', cursor: 'pointer' }}
                />
              </label>
            </>
          )}

          {/* Reset */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '4px', borderTop: '1px solid var(--border-default)' }}>
            <button
              type="button"
              onClick={() => onChange(DEFAULT_GLASS_CONFIG)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--text-muted)',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                padding: '4px 6px',
              }}
            >
              <RotateCcw size={12} />
              Reset Apple Defaults
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SliderRow({
  label,
  valueDisplay,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueDisplay: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
        <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>{label}</span>
        <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)', fontWeight: 600 }}>
          {valueDisplay}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', accentColor: 'var(--lime)', cursor: 'pointer' }}
      />
    </div>
  );
}
