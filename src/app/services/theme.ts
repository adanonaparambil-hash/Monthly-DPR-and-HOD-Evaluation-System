import { ApplicationRef, Injectable, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { map } from 'rxjs/operators';

/* ════════════════════════════════════════════════════════════════════════
   THEME ENGINE
   - 5 "classic" themes (light / dark / ocean / royal / glass) keep their
     original hand-tuned code path (applyClassic), unchanged.
   - Every other theme — the extra presets and the user's own custom
     themes — is a ThemeSpec run through one engine (applyEngine):
     sidebar from colour 1 → colour 2, accent, light or dark pages, and a
     site-wide tint layer (.theme-tint in layout) that recolours all pages:
       dark  → mix-blend-mode: screen   (lifts the dark slate pages into the hue)
       light → mix-blend-mode: multiply (gives white surfaces a soft wash)
   - Saved per signed-in user in localStorage (appTheme:<EMPID>,
     appCustomThemes:<EMPID>, appThemeMotion:<EMPID>); before login the
     last theme used on this browser is shown.
   ════════════════════════════════════════════════════════════════════════ */

export type ThemeName = string;              // a preset id or a custom theme id ('c-…')
export type ThemeMode = 'light' | 'dark';
export type ThemeStyle = 'gradient' | 'solid' | 'glass';
export type ThemeGroup = 'classic' | 'dark' | 'light' | 'mine';

export interface ThemeSpec {
  id: string;
  label: string;
  mode: ThemeMode;
  c1: string;          // sidebar colour 1 / main hue
  c2: string;          // sidebar colour 2 (mixed with colour 1)
  accent: string;      // buttons, highlights, active marks
  style: ThemeStyle;   // sidebar: gradient mix, solid colour 1, or frosted glass (dark only)
  angle: number;       // direction of the colour mix, degrees
  tint: number;        // 0–100: how strongly the pages take the colour
  group: ThemeGroup;
  legacy?: boolean;    // the 5 original themes
}

/** Kept for old callers: the classic list in the former shape. */
export interface ThemeOption {
  name: ThemeName;
  label: string;
  swatch1: string;
  swatch2: string;
  isDark: boolean;
}

type Hsl = { h: number; s: number; l: number };

const ENGINE_CLASSES = ['th-custom', 'th-light', 'th-dark', 'th-ink-dark', 'th-glass'];
const LEGACY_CLASSES = ['dark-theme', 'ocean-theme', 'royal-theme', 'glass-theme'];
const MAX_CUSTOM = 12;

const P = (id: string, label: string, mode: ThemeMode, c1: string, c2: string, accent: string,
           style: ThemeStyle = 'gradient', angle = 160, tint = mode === 'dark' ? 70 : 55): ThemeSpec =>
  ({ id, label, mode, c1, c2, accent, style, angle, tint, group: mode });

@Injectable({ providedIn: 'root' })
export class Theme {
  /* ── the original five ─────────────────────────────────────────────── */
  static readonly CLASSIC: ThemeSpec[] = [
    { id: 'light', label: 'Light', mode: 'light', c1: '#1B2A38', c2: '#10b981', accent: '#cc9933', style: 'gradient', angle: 135, tint: 0,  group: 'classic', legacy: true },
    { id: 'dark',  label: 'Dark',  mode: 'dark',  c1: '#111827', c2: '#1f2937', accent: '#cc9933', style: 'solid',    angle: 160, tint: 0,  group: 'classic', legacy: true },
    { id: 'ocean', label: 'Ocean', mode: 'dark',  c1: '#0c4a6e', c2: '#0284c7', accent: '#06b6d4', style: 'gradient', angle: 160, tint: 70, group: 'classic', legacy: true },
    { id: 'royal', label: 'Royal', mode: 'dark',  c1: '#1e0a4a', c2: '#6d28d9', accent: '#a855f7', style: 'gradient', angle: 160, tint: 70, group: 'classic', legacy: true },
    { id: 'glass', label: 'Glass', mode: 'dark',  c1: '#7c3aed', c2: '#06b6d4', accent: '#06b6d4', style: 'glass',    angle: 135, tint: 70, group: 'classic', legacy: true },
  ];

  /* ── extra presets (engine) ────────────────────────────────────────── */
  static readonly PRESETS: ThemeSpec[] = [
    // dark
    P('forest',   'Forest',    'dark', '#052e22', '#059669', '#fbbf24'),
    P('emerald',  'Emerald',   'dark', '#022c22', '#10b981', '#6ee7b7'),
    P('teal',     'Lagoon',    'dark', '#042f2e', '#0d9488', '#5eead4'),
    P('midnight', 'Midnight',  'dark', '#020617', '#1e3a8a', '#60a5fa'),
    P('indigo',   'Indigo',    'dark', '#1e1b4b', '#4f46e5', '#a5b4fc'),
    P('aurora',   'Aurora',    'dark', '#0f766e', '#7c3aed', '#2dd4bf', 'glass', 135, 75),
    P('neon',     'Neon',      'dark', '#1e1b4b', '#db2777', '#22d3ee'),
    P('sunset',   'Sunset',    'dark', '#431407', '#ea580c', '#fde047'),
    P('crimson',  'Crimson',   'dark', '#4c0519', '#e11d48', '#fda4af'),
    P('coffee',   'Coffee',    'dark', '#2b1a10', '#92400e', '#fcd34d'),
    P('graphite', 'Graphite',  'dark', '#18181b', '#52525b', '#a3e635', 'gradient', 160, 45),
    P('galaxy',   'Galaxy',    'dark', '#2e1065', '#be185d', '#c4b5fd', 'glass', 135, 75),
    // light
    P('sky',      'Sky',       'light', '#0c4a6e', '#0ea5e9', '#0284c7'),
    P('mint',     'Mint',      'light', '#064e3b', '#10b981', '#059669'),
    P('lavender', 'Lavender',  'light', '#3b0764', '#a78bfa', '#7c3aed'),
    P('rose',     'Rose',      'light', '#881337', '#fb7185', '#e11d48'),
    P('sand',     'Sand',      'light', '#78350f', '#d97706', '#b45309'),
    P('peach',    'Peach',     'light', '#9a3412', '#f97316', '#ea580c'),
    P('berry',    'Berry',     'light', '#701a75', '#e879f9', '#c026d3'),
    P('steel',    'Steel',     'light', '#0f172a', '#475569', '#2563eb'),
    P('cloud',    'Cloud',     'light', '#e0f2fe', '#ede9fe', '#4f46e5', 'gradient', 160, 40),
    P('blossom',  'Blossom',   'light', '#fce7f3', '#fef3c7', '#db2777', 'gradient', 160, 45),
  ];

  /** Old shape, classic themes only. */
  static readonly OPTIONS: ThemeOption[] = Theme.CLASSIC.map(t =>
    ({ name: t.id, label: t.label, swatch1: t.c1, swatch2: t.c2, isDark: t.mode === 'dark' }));

  /** Ready-made colours for the colour pickers. */
  static readonly PALETTE: string[] = [
    '#0f172a', '#1B2A38', '#7f1d1d', '#e11d48', '#db2777', '#c026d3', '#7c3aed', '#4f46e5',
    '#2563eb', '#0284c7', '#0891b2', '#0d9488', '#059669', '#10b981', '#65a30d', '#ca8a04',
    '#f59e0b', '#ea580c', '#92400e', '#52525b', '#fda4af', '#a5b4fc', '#5eead4', '#fde047',
  ];

  private appRef = inject(ApplicationRef);

  private user = '';
  private customs: ThemeSpec[] = [];
  private current: ThemeSpec = Theme.CLASSIC[0];
  private preview: ThemeSpec | null = null;          // live preview while editing
  private motionOn = true;
  private classes: string[] = [];

  private themeSubject = new BehaviorSubject<ThemeName>('light');
  public theme$ = this.themeSubject.asObservable();
  public isDarkMode$ = this.theme$.pipe(map(() => this.shown.mode === 'dark'));
  private customsSubject = new BehaviorSubject<ThemeSpec[]>([]);
  public customThemes$ = this.customsSubject.asObservable();

  constructor() {
    // before login: the last theme this browser used (old boolean darkMode → 'dark')
    const saved = localStorage.getItem('appTheme');
    const legacyDark = localStorage.getItem('darkMode') === 'true';
    this.motionOn = localStorage.getItem('appThemeMotion') !== 'false';
    this.customs = this.readCustoms('appCustomThemes');
    this.customsSubject.next(this.customs);
    const initial = saved === 'slate' ? 'dark' : (saved || (legacyDark ? 'dark' : 'light'));
    this.current = this.find(initial) ?? Theme.CLASSIC[0];
    this.render(false);
  }

  /* ── public API ────────────────────────────────────────────────────── */

  get currentTheme(): ThemeName { return this.current.id; }
  get currentSpec(): ThemeSpec { return this.current; }
  get isDarkMode(): boolean { return this.shown.mode === 'dark'; }
  get motion(): boolean { return this.motionOn; }
  get customThemes(): ThemeSpec[] { return this.customs; }
  /** Classes for .layout-container (layout binds them with ngClass). */
  get layoutClasses(): string[] { return this.classes; }

  /** Load the signed-in user's own theme, custom themes and motion choice. */
  bindUser(userId: string | null | undefined): void {
    const u = (userId ?? '').toString().trim().toUpperCase();
    if (!u || u === this.user) return;
    this.user = u;
    const savedTheme = localStorage.getItem(this.key('appTheme'));
    const savedMotion = localStorage.getItem(this.key('appThemeMotion'));
    if (localStorage.getItem(this.key('appCustomThemes')) !== null) {
      this.customs = this.readCustoms(this.key('appCustomThemes'));
    } else {
      this.persistCustoms();                       // first visit: keep what this browser had
    }
    if (savedMotion !== null) this.motionOn = savedMotion !== 'false';
    const spec = savedTheme ? this.find(savedTheme) : null;
    if (spec) this.current = spec; else localStorage.setItem(this.key('appTheme'), this.current.id);
    localStorage.setItem('appTheme', this.current.id);
    this.customsSubject.next(this.customs);
    this.render(false);
  }

  /** Switch theme. `origin` (click point) plays the circular reveal. */
  setTheme(name: ThemeName, origin?: { x: number; y: number }): void {
    const spec = this.find(name);
    if (!spec) return;
    this.preview = null;
    this.current = spec;
    localStorage.setItem('appTheme', spec.id);
    if (this.user) localStorage.setItem(this.key('appTheme'), spec.id);
    this.transition(() => this.render(true), origin);
  }

  /** Show a theme without saving it (the studio's live preview); null = back to the saved one. */
  previewTheme(spec: ThemeSpec | null): void {
    this.preview = spec ? { ...spec } : null;
    this.render(false);                            // called from a UI event: Angular refreshes after it
  }

  /** Save (add or update) a custom theme and switch to it. */
  saveCustom(spec: ThemeSpec, origin?: { x: number; y: number }): ThemeSpec {
    const clean: ThemeSpec = {
      ...spec, group: 'mine', legacy: false,
      id: spec.id?.startsWith('c-') ? spec.id : 'c-' + Date.now().toString(36),
      label: (spec.label || '').trim().slice(0, 24) || 'My theme',
    };
    const i = this.customs.findIndex(c => c.id === clean.id);
    this.customs = i >= 0
      ? this.customs.map(c => (c.id === clean.id ? clean : c))
      : [clean, ...this.customs].slice(0, MAX_CUSTOM);
    this.persistCustoms();
    this.customsSubject.next(this.customs);
    this.setTheme(clean.id, origin);
    return clean;
  }

  deleteCustom(id: string): void {
    this.customs = this.customs.filter(c => c.id !== id);
    this.persistCustoms();
    this.customsSubject.next(this.customs);
    if (this.current.id === id) this.setTheme('light');
  }

  setMotion(on: boolean): void {
    this.motionOn = on;
    localStorage.setItem('appThemeMotion', String(on));
    if (this.user) localStorage.setItem(this.key('appThemeMotion'), String(on));
    this.render(false);
  }

  /** Legacy toggle: cycles light ↔ dark only. */
  toggleTheme(): void {
    this.setTheme(this.current.mode === 'dark' ? 'light' : 'dark');
  }

  /** Every theme the user can pick. */
  allThemes(): ThemeSpec[] { return [...Theme.CLASSIC, ...Theme.PRESETS, ...this.customs]; }

  /** A pleasant random combination for "Surprise me". */
  static randomSpec(mode: ThemeMode): ThemeSpec {
    const h = Math.floor(Math.random() * 360);
    const h2 = (h + 25 + Math.floor(Math.random() * 50)) % 360;
    const ha = (h + 150 + Math.floor(Math.random() * 60)) % 360;
    const dark = mode === 'dark';
    return {
      id: '', label: '', mode, group: 'mine',
      c1: hslHex({ h, s: dark ? 72 : 65, l: dark ? 14 : 28 }),
      c2: hslHex({ h: h2, s: dark ? 75 : 72, l: dark ? 42 : 55 }),
      accent: hslHex({ h: ha, s: 85, l: dark ? 62 : 44 }),
      style: 'gradient', angle: [135, 160, 180, 200][Math.floor(Math.random() * 4)], tint: dark ? 70 : 55,
    };
  }

  /* ── internals ─────────────────────────────────────────────────────── */

  /** The theme on screen: the live preview if any, else the saved one. */
  private get shown(): ThemeSpec { return this.preview ?? this.current; }

  private key(base: string): string { return this.user ? `${base}:${this.user}` : base; }

  private find(id: string): ThemeSpec | null {
    return this.allThemes().find(t => t.id === id) ?? null;
  }

  private readCustoms(key: string): ThemeSpec[] {
    try {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(list)) return [];
      return list
        .filter(t => t && typeof t.id === 'string' && t.id.startsWith('c-') && isHex(t.c1) && isHex(t.c2) && isHex(t.accent))
        .map(t => ({
          id: t.id, label: String(t.label || 'My theme').slice(0, 24),
          c1: t.c1, c2: t.c2, accent: t.accent,
          mode: (t.mode === 'light' ? 'light' : 'dark') as ThemeMode,
          style: (['gradient', 'solid', 'glass'].includes(t.style) ? t.style : 'gradient') as ThemeStyle,
          angle: clampNum(t.angle, 0, 360, 160), tint: clampNum(t.tint, 0, 100, 60),
          group: 'mine' as ThemeGroup, legacy: false,
        }))
        .slice(0, MAX_CUSTOM);
    } catch { return []; }
  }

  private persistCustoms(): void {
    const json = JSON.stringify(this.customs);
    localStorage.setItem('appCustomThemes', json);
    if (this.user) localStorage.setItem(this.key('appCustomThemes'), json);
  }

  private reducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** Circular reveal of the new theme from the click point (View Transitions API). */
  private transition(apply: () => void, origin?: { x: number; y: number }): void {
    const doc = document as any;
    if (!origin || !this.motionOn || this.reducedMotion() || typeof doc.startViewTransition !== 'function') {
      apply();
      return;
    }
    const { x, y } = origin;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.documentElement.classList.add('th-switching');
    const vt = doc.startViewTransition(() => apply());
    vt.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' });
    }).catch(() => { /* transition skipped — the theme is applied anyway */ });
    vt.finished.finally(() => document.documentElement.classList.remove('th-switching'));
  }

  private render(tick: boolean): void {
    const spec = this.shown;
    this.applyTheme(spec);
    const motion = this.motionOn && !this.reducedMotion();
    document.body.classList.toggle('th-motion', motion);
    this.classes = this.buildClasses(spec, motion);
    this.themeSubject.next(spec.id);
    if (tick) {
      try { this.appRef.tick(); } catch { /* already inside a change-detection pass */ }
    }
  }

  private buildClasses(spec: ThemeSpec, motion: boolean): string[] {
    const c: string[] = [];
    if (spec.mode === 'dark') c.push('dark-theme');
    if (spec.legacy) {
      if (spec.id === 'ocean' || spec.id === 'royal' || spec.id === 'glass') c.push(spec.id + '-theme');
    } else {
      c.push('th-custom', spec.mode === 'dark' ? 'th-dark' : 'th-light');
      if (spec.style === 'glass' && spec.mode === 'dark') c.push('glass-theme', 'th-glass');
      if (inkIsDark(spec)) c.push('th-ink-dark');
    }
    if (spec.style === 'gradient') c.push('th-flow');
    if (motion) c.push('th-motion');
    return c;
  }

  private applyTheme(spec: ThemeSpec): void {
    const body = document.body;
    const root = document.documentElement;

    body.classList.remove(...LEGACY_CLASSES, ...ENGINE_CLASSES);
    body.style.removeProperty('background');
    body.style.removeProperty('background-attachment');

    // sidebar colours for every theme (the motion "flow" reads them)
    root.style.setProperty('--th-c1', spec.c1);
    root.style.setProperty('--th-c2', spec.c2);
    root.style.setProperty('--th-accent', spec.accent);
    root.style.setProperty('--th-angle', `${spec.angle}deg`);
    root.style.setProperty('--th-flow',
      `linear-gradient(${spec.angle}deg, ${spec.c1} 0%, ${spec.c2} 33%, ${spec.c1} 66%, ${spec.c2} 100%)`);
    root.style.setProperty('--th-glow', hexA(spec.accent, 0.45));

    if (spec.legacy) {
      this.applyClassic(spec.id);
    } else {
      this.applyEngine(spec);
    }

    root.style.setProperty('--gradient-primary',   `linear-gradient(135deg, var(--primary-color), var(--secondary-color))`);
    root.style.setProperty('--gradient-secondary', `linear-gradient(135deg, var(--secondary-color), var(--primary-color))`);
    root.style.setProperty('--gradient-accent',    `linear-gradient(135deg, var(--accent-color), var(--accent-color))`);
  }

  /** Engine: any preset or custom theme. */
  private applyEngine(t: ThemeSpec): void {
    const body = document.body;
    const set = (k: string, v: string) => document.documentElement.style.setProperty(k, v);
    const a = hexHsl(t.c1), b = hexHsl(t.c2), acc = hexHsl(t.accent);
    const dark = t.mode === 'dark';
    const glass = dark && t.style === 'glass';
    const sat = (x: Hsl, max: number) => Math.min(x.s, max);

    body.classList.add('th-custom', dark ? 'th-dark' : 'th-light');
    if (dark) body.classList.add('dark-theme');
    if (glass) body.classList.add('glass-theme', 'th-glass');
    if (inkIsDark(t)) body.classList.add('th-ink-dark');

    // sidebar
    set('--th-sidebar-bg', t.style === 'solid' ? t.c1
      : glass ? 'rgba(255,255,255,0.07)'
      : `linear-gradient(${t.angle}deg, ${t.c1} 0%, ${t.c2} 100%)`);

    // accent: readable on the page (darker on light pages, lighter on dark pages)
    const accInk = hslHex({ ...acc, l: dark ? Math.max(acc.l, 62) : Math.min(acc.l, 40) });
    set('--th-accent-ink', accInk);
    set('--th-accent-soft', hexA(t.accent, dark ? 0.2 : 0.14));

    // the site-wide colour layer
    const k = t.tint / 100;
    if (dark) {
      const L = 2 + k * 15;                                    // 2–17 % lightness, screened over the page
      set('--th-blend', 'screen');
      set('--th-tint', k <= 0 ? 'transparent'
        : `linear-gradient(160deg, ${hslHex({ h: a.h, s: sat(a, 90), l: L })} 0%, `
        + `${hslHex({ h: mixHue(a.h, b.h), s: sat(b, 90), l: L * 0.85 })} 50%, ${hslHex({ h: b.h, s: sat(b, 90), l: L })} 100%)`);
    } else {
      const L = 100 - k * 8;                                   // 92–100 %, multiplied over the page
      set('--th-blend', 'multiply');
      set('--th-tint', k <= 0 ? 'transparent'
        : `linear-gradient(160deg, ${hslHex({ h: a.h, s: sat(a, 70), l: L })} 0%, `
        + `${hslHex({ h: b.h, s: sat(b, 70), l: L + (100 - L) * 0.35 })} 100%)`);
    }

    if (glass) {
      body.style.background = `linear-gradient(135deg, ${hslHex({ h: a.h, s: 60, l: 9 })} 0%, ${hslHex({ h: a.h, s: 50, l: 24 })} 35%, `
        + `${hslHex({ h: b.h, s: 45, l: 18 })} 65%, ${hslHex({ h: b.h, s: 65, l: 13 })} 100%)`;
      body.style.backgroundAttachment = 'fixed';
    }

    // the shared variables most pages read
    if (dark) {
      set('--primary-color',        hslHex({ h: a.h, s: sat(a, 70), l: 20 }));
      set('--secondary-color',      hslHex({ h: b.h, s: sat(b, 70), l: 30 }));
      set('--accent-color',         accInk);
      set('--text-primary',         hslHex({ h: a.h, s: sat(a, 30), l: 95 }));
      set('--text-secondary',       hslHex({ h: a.h, s: sat(a, 25), l: 75 }));
      set('--background-primary',   hslHex({ h: a.h, s: sat(a, 45), l: 7 }));
      set('--background-secondary', hslHex({ h: a.h, s: sat(a, 40), l: 12 }));
      set('--border-color',         hslHex({ h: a.h, s: sat(a, 30), l: 22 }));
      set('--success-color', '#34d399'); set('--warning-color', '#fbbf24');
      set('--error-color',   '#f87171'); set('--info-color',    '#60a5fa');
    } else {
      set('--primary-color',        hslHex({ ...a, l: Math.min(a.l, 25) }));
      set('--secondary-color',      hslHex({ ...b, l: Math.min(b.l, 45) }));
      set('--accent-color',         accInk);
      set('--text-primary',         '#1f2937');
      set('--text-secondary',       '#6b7280');
      set('--background-primary',   hslHex({ h: a.h, s: sat(a, 40), l: 98 }));
      set('--background-secondary', '#ffffff');
      set('--border-color',         hslHex({ h: a.h, s: sat(a, 25), l: 90 }));
      set('--success-color', '#22c55e'); set('--warning-color', '#f59e0b');
      set('--error-color',   '#ef4444'); set('--info-color',    '#3b82f6');
    }
  }

  /** The five original themes — unchanged from before the engine. */
  private applyClassic(name: string): void {
    const body = document.body;
    const root = document.documentElement;

    switch (name) {
      // ── Light ────────────────────────────────────────────────────────────
      case 'light':
        root.style.setProperty('--primary-color',        '#1B2A38');
        root.style.setProperty('--secondary-color',      '#10b981');
        root.style.setProperty('--accent-color',         '#cc9933');
        root.style.setProperty('--text-primary',         '#1f2937');
        root.style.setProperty('--text-secondary',       '#6b7280');
        root.style.setProperty('--background-primary',   '#f8fafc');
        root.style.setProperty('--background-secondary', '#ffffff');
        root.style.setProperty('--border-color',         '#e5e7eb');
        root.style.setProperty('--success-color',        '#22c55e');
        root.style.setProperty('--warning-color',        '#f59e0b');
        root.style.setProperty('--error-color',          '#ef4444');
        root.style.setProperty('--info-color',           '#3b82f6');
        break;

      // ── Dark ─────────────────────────────────────────────────────────────
      case 'dark':
        body.classList.add('dark-theme');
        root.style.setProperty('--primary-color',        '#1f2937');
        root.style.setProperty('--secondary-color',      '#374151');
        root.style.setProperty('--accent-color',         '#cc9933');
        root.style.setProperty('--text-primary',         '#f9fafb');
        root.style.setProperty('--text-secondary',       '#d1d5db');
        root.style.setProperty('--background-primary',   '#111827');
        root.style.setProperty('--background-secondary', '#1f2937');
        root.style.setProperty('--border-color',         '#374151');
        root.style.setProperty('--success-color',        '#34d399');
        root.style.setProperty('--warning-color',        '#fbbf24');
        root.style.setProperty('--error-color',          '#f87171');
        root.style.setProperty('--info-color',           '#60a5fa');
        break;

      // ── Ocean ────────────────────────────────────────────────────────────
      case 'ocean':
        body.classList.add('dark-theme', 'ocean-theme');
        root.style.setProperty('--primary-color',        '#0c4a6e');
        root.style.setProperty('--secondary-color',      '#0369a1');
        root.style.setProperty('--accent-color',         '#06b6d4');
        root.style.setProperty('--text-primary',         '#e0f2fe');
        root.style.setProperty('--text-secondary',       '#7dd3fc');
        root.style.setProperty('--background-primary',   '#071729');
        root.style.setProperty('--background-secondary', '#0a2440');
        root.style.setProperty('--border-color',         '#164e78');
        root.style.setProperty('--success-color',        '#34d399');
        root.style.setProperty('--warning-color',        '#fbbf24');
        root.style.setProperty('--error-color',          '#f87171');
        root.style.setProperty('--info-color',           '#38bdf8');
        break;

      // ── Royal ────────────────────────────────────────────────────────────
      case 'royal':
        body.classList.add('dark-theme', 'royal-theme');
        root.style.setProperty('--primary-color',        '#2d1b69');
        root.style.setProperty('--secondary-color',      '#5b21b6');
        root.style.setProperty('--accent-color',         '#a855f7');
        root.style.setProperty('--text-primary',         '#ede9fe');
        root.style.setProperty('--text-secondary',       '#c4b5fd');
        root.style.setProperty('--background-primary',   '#0d0620');
        root.style.setProperty('--background-secondary', '#1a0d3d');
        root.style.setProperty('--border-color',         '#3b1f7a');
        root.style.setProperty('--success-color',        '#34d399');
        root.style.setProperty('--warning-color',        '#fbbf24');
        root.style.setProperty('--error-color',          '#f87171');
        root.style.setProperty('--info-color',           '#c084fc');
        break;

      // ── Glass ─────────────────────────────────────────────────────────────
      case 'glass':
        body.classList.add('dark-theme', 'glass-theme');
        body.style.background = 'linear-gradient(135deg, #0f0c29 0%, #302b63 35%, #24243e 65%, #0f3443 100%)';
        body.style.backgroundAttachment = 'fixed';
        root.style.setProperty('--primary-color',        '#1d1945');
        root.style.setProperty('--secondary-color',      '#2a2366');
        root.style.setProperty('--accent-color',         '#06b6d4');
        root.style.setProperty('--text-primary',         '#ffffff');
        root.style.setProperty('--text-secondary',       'rgba(255,255,255,0.7)');
        // opaque so modals/panels that read these variables stay readable
        root.style.setProperty('--background-primary',   '#14112e');
        root.style.setProperty('--background-secondary', '#1d1945');
        root.style.setProperty('--border-color',         'rgba(255,255,255,0.15)');
        root.style.setProperty('--success-color',        '#34d399');
        root.style.setProperty('--warning-color',        '#fbbf24');
        root.style.setProperty('--error-color',          '#f87171');
        root.style.setProperty('--info-color',           '#38bdf8');
        break;
    }
  }
}

/* ── colour helpers ─────────────────────────────────────────────────── */

export function isHex(v: unknown): v is string {
  return typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());
}

function clampNum(v: unknown, min: number, max: number, dflt: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

function hexRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexHsl(hex: string): Hsl {
  const [r, g, b] = hexRgb(hex).map(v => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function hslHex({ h, s, l }: Hsl): string {
  const S = Math.max(0, Math.min(100, s)) / 100, L = Math.max(0, Math.min(100, l)) / 100;
  const hh = ((h % 360) + 360) % 360;
  const k = (n: number) => (n + hh / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}

export function hexA(hex: string, alpha: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function luminance(hex: string): number {
  const [r, g, b] = hexRgb(hex).map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Light sidebar colours need dark text (white would vanish). */
export function inkIsDark(t: Pick<ThemeSpec, 'c1' | 'c2' | 'mode' | 'style' | 'legacy'>): boolean {
  if (t.legacy || (t.mode === 'dark' && t.style === 'glass')) return false;
  const lum = t.style === 'solid' ? luminance(t.c1) : (luminance(t.c1) + luminance(t.c2)) / 2;
  return lum > 0.4;
}

function mixHue(h1: number, h2: number): number {
  const d = ((h2 - h1 + 540) % 360) - 180;
  return (h1 + d / 2 + 360) % 360;
}
