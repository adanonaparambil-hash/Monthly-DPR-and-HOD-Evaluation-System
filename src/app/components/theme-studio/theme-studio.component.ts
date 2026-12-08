import { Component, EventEmitter, OnDestroy, OnInit, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Theme, ThemeMode, ThemeSpec, ThemeStyle, hexA, hexHsl, hslHex, inkIsDark, isHex } from '../../services/theme';

type Tab = 'presets' | 'create';
type ColourKey = 'c1' | 'c2' | 'accent';

/**
 * Theme Studio — the header's palette panel.
 *  Presets: classic + extra dark / light themes + the user's own ("My themes").
 *  Create:  pick light/dark, two sidebar colours (mixed), an accent, mix direction,
 *           sidebar style and how strongly pages take the colour; the whole portal
 *           previews live and "Save theme" keeps it for this user.
 */
@Component({
  selector: 'app-theme-studio',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './theme-studio.component.html',
  styleUrls: ['./theme-studio.component.css'],
})
export class ThemeStudioComponent implements OnInit, OnDestroy {
  @Output() close = new EventEmitter<void>();

  readonly theme = inject(Theme);
  readonly palette = Theme.PALETTE;
  readonly classic = Theme.CLASSIC;
  readonly darkPresets = Theme.PRESETS.filter(t => t.mode === 'dark');
  readonly lightPresets = Theme.PRESETS.filter(t => t.mode === 'light');
  readonly colourRows: { key: ColourKey; label: string; hint: string }[] = [
    { key: 'c1', label: 'Colour 1', hint: 'Sidebar top' },
    { key: 'c2', label: 'Colour 2', hint: 'Mixed in' },
    { key: 'accent', label: 'Accent', hint: 'Highlights' },
  ];
  readonly styles: { key: ThemeStyle; label: string; icon: string }[] = [
    { key: 'gradient', label: 'Mix', icon: 'fa-wand-magic-sparkles' },
    { key: 'solid', label: 'Solid', icon: 'fa-square' },
    { key: 'glass', label: 'Glass', icon: 'fa-gem' },
  ];

  tab: Tab = 'presets';
  draft: ThemeSpec = Theme.randomSpec('dark');
  editingId: string | null = null;
  previewing = false;
  openPalette: ColourKey | null = null;
  confirmDelete: string | null = null;
  hexText: Record<ColourKey, string> = { c1: '', c2: '', accent: '' };

  get current(): string { return this.theme.currentTheme; }
  get customs(): ThemeSpec[] { return this.theme.customThemes; }
  get motion(): boolean { return this.theme.motion; }

  ngOnInit(): void {
    const cur = this.theme.currentSpec;
    if (cur.group === 'mine') this.tab = 'presets';
  }

  ngOnDestroy(): void {
    if (this.previewing) this.theme.previewTheme(null);   // closed without saving: back to the saved theme
  }

  /* ── presets ─────────────────────────────────────────────────────── */

  pick(t: ThemeSpec, ev: MouseEvent): void {
    ev.stopPropagation();
    this.previewing = false;
    this.theme.setTheme(t.id, { x: ev.clientX, y: ev.clientY });
  }

  edit(t: ThemeSpec, ev: Event): void {
    ev.stopPropagation();
    this.startDraft({ ...t }, t.group === 'mine' ? t.id : null);
  }

  askDelete(t: ThemeSpec, ev: Event): void {
    ev.stopPropagation();
    this.confirmDelete = this.confirmDelete === t.id ? null : t.id;
  }

  doDelete(t: ThemeSpec, ev: Event): void {
    ev.stopPropagation();
    this.theme.deleteCustom(t.id);
    this.confirmDelete = null;
  }

  /* ── create ──────────────────────────────────────────────────────── */

  setTab(tab: Tab, ev?: Event): void {
    ev?.stopPropagation();
    if (tab === this.tab) return;
    if (tab === 'create') {
      const cur = this.theme.currentSpec;
      // start from the theme on screen: edit it if it is the user's own, else copy it as a new one
      this.startDraft({ ...cur, label: cur.group === 'mine' ? cur.label : '' }, cur.group === 'mine' ? cur.id : null);
    } else {
      this.tab = 'presets';
      if (this.previewing) { this.theme.previewTheme(null); this.previewing = false; }
    }
  }

  private startDraft(spec: ThemeSpec, editingId: string | null): void {
    this.draft = { ...spec, legacy: false, group: 'mine', id: editingId ?? '' };
    if (this.draft.mode === 'light' && this.draft.style === 'glass') this.draft.style = 'gradient';
    if (!this.draft.tint && this.draft.tint !== 0) this.draft.tint = 60;
    this.editingId = editingId;
    this.syncHex();
    this.tab = 'create';
    this.live();
  }

  /** Every change previews on the whole portal at once. */
  live(): void {
    this.previewing = true;
    this.theme.previewTheme(this.draft);
  }

  setMode(mode: ThemeMode, ev: Event): void {
    ev.stopPropagation();
    if (this.draft.mode === mode) return;
    // keep the hues, move the colours to suit light or dark pages
    const a = hexHsl(this.draft.c1), b = hexHsl(this.draft.c2), c = hexHsl(this.draft.accent);
    this.draft.mode = mode;
    if (mode === 'dark') {
      this.draft.c1 = hslHex({ ...a, l: Math.min(a.l, 16) });
      this.draft.c2 = hslHex({ ...b, l: Math.min(Math.max(b.l, 30), 46) });
      this.draft.accent = hslHex({ ...c, l: Math.max(c.l, 60) });
      this.draft.tint = 70;
    } else {
      this.draft.c1 = hslHex({ ...a, l: Math.min(Math.max(a.l, 20), 32) });
      this.draft.c2 = hslHex({ ...b, l: Math.min(Math.max(b.l, 40), 52) });
      this.draft.accent = hslHex({ ...c, l: Math.min(c.l, 45) });
      this.draft.tint = 55;
      if (this.draft.style === 'glass') this.draft.style = 'gradient';
    }
    this.syncHex();
    this.live();
  }

  setStyle(s: ThemeStyle, ev: Event): void {
    ev.stopPropagation();
    if (s === 'glass' && this.draft.mode === 'light') return;
    this.draft.style = s;
    this.live();
  }

  setColour(key: ColourKey, value: string): void {
    if (!isHex(value)) return;
    this.draft[key] = value.toLowerCase();
    this.hexText[key] = this.draft[key];
    this.live();
  }

  onHexInput(key: ColourKey, value: string): void {
    this.hexText[key] = value;
    const v = value.trim().startsWith('#') ? value.trim() : '#' + value.trim();
    if (isHex(v)) this.setColour(key, v);
  }

  togglePalette(key: ColourKey, ev: Event): void {
    ev.stopPropagation();
    this.openPalette = this.openPalette === key ? null : key;
  }

  surprise(ev: Event): void {
    ev.stopPropagation();
    const r = Theme.randomSpec(this.draft.mode);
    this.draft = { ...this.draft, c1: r.c1, c2: r.c2, accent: r.accent, angle: r.angle };
    this.syncHex();
    this.live();
  }

  swap(ev: Event): void {
    ev.stopPropagation();
    this.draft = { ...this.draft, c1: this.draft.c2, c2: this.draft.c1 };
    this.syncHex();
    this.live();
  }

  save(ev: MouseEvent): void {
    ev.stopPropagation();
    const saved = this.theme.saveCustom(
      { ...this.draft, id: this.editingId ?? '', label: this.draft.label?.trim() || this.suggestName() },
      { x: ev.clientX, y: ev.clientY });
    this.previewing = false;
    this.editingId = saved.id;
    this.draft = { ...saved };
    this.tab = 'presets';
  }

  cancel(ev: Event): void {
    ev.stopPropagation();
    if (this.previewing) this.theme.previewTheme(null);
    this.previewing = false;
    this.tab = 'presets';
  }

  setMotion(on: boolean, ev: Event): void {
    ev.stopPropagation();
    this.theme.setMotion(on);
    if (this.previewing) this.theme.previewTheme(this.draft);
  }

  /* ── swatch / preview drawing ────────────────────────────────────── */

  sideBg(t: ThemeSpec): string {
    if (t.style === 'solid') return t.c1;
    if (t.style === 'glass' && t.mode === 'dark') return 'rgba(255,255,255,0.14)';
    return `linear-gradient(${t.angle}deg, ${t.c1}, ${t.c2})`;
  }

  pageBg(t: ThemeSpec): string {
    const a = hexHsl(t.c1), b = hexHsl(t.c2);
    if (t.style === 'glass' && t.mode === 'dark') {
      return `linear-gradient(135deg, ${hslHex({ h: a.h, s: 60, l: 12 })}, ${hslHex({ h: a.h, s: 50, l: 26 })}, ${hslHex({ h: b.h, s: 60, l: 16 })})`;
    }
    if (t.mode === 'dark') {
      const L = 6 + (t.tint / 100) * 8;
      return `linear-gradient(160deg, ${hslHex({ h: a.h, s: Math.min(a.s, 55), l: L })}, ${hslHex({ h: b.h, s: Math.min(b.s, 55), l: L })})`;
    }
    const L = 99 - (t.tint / 100) * 5;
    return `linear-gradient(160deg, ${hslHex({ h: a.h, s: Math.min(a.s, 60), l: L })}, #ffffff)`;
  }

  cardBg(t: ThemeSpec): string {
    if (t.mode === 'light') return '#ffffff';
    const a = hexHsl(t.c1);
    return t.style === 'glass' ? 'rgba(255,255,255,0.1)' : hslHex({ h: a.h, s: Math.min(a.s, 45), l: 14 + (t.tint / 100) * 6 });
  }

  inkDark(t: ThemeSpec): boolean { return inkIsDark(t); }
  soft(hex: string, a: number): string { return isHex(hex) ? hexA(hex, a) : 'transparent'; }

  trackBg(key: 'angle' | 'tint'): string {
    if (key === 'angle') return `linear-gradient(90deg, ${this.draft.c1}, ${this.draft.c2}, ${this.draft.c1})`;
    return `linear-gradient(90deg, ${this.draft.mode === 'dark' ? '#0f172a' : '#ffffff'}, ${this.draft.c2})`;
  }

  trackBy(_: number, t: ThemeSpec): string { return t.id; }

  private syncHex(): void {
    this.hexText = { c1: this.draft.c1, c2: this.draft.c2, accent: this.draft.accent };
  }

  private suggestName(): string {
    const h = hexHsl(this.draft.c2).h;
    const names: [number, string][] = [[15, 'Ruby'], [40, 'Amber'], [65, 'Citrus'], [150, 'Jade'], [190, 'Lagoon'],
      [225, 'Cobalt'], [260, 'Violet'], [290, 'Orchid'], [330, 'Fuchsia'], [360, 'Ruby']];
    const base = names.find(([max]) => h <= max)?.[1] ?? 'My theme';
    return `${base} ${this.draft.mode === 'dark' ? 'Night' : 'Day'}`;
  }
}
