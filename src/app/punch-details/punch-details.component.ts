import {
  AfterViewInit, ChangeDetectorRef, Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, ViewChild, inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { HttpResponse } from '@angular/common/http';
import { Api } from '../services/api';

/* ════════════════════════════════════════════════════════════════════════
   Attendance → Punch Details (replaces old Punching_Search.aspx).
   Design: v7 "Calendar Board" (2026-12-09) — the month IS the page: one card per day with its
   in/out timeline and hours, a summary side panel (ring, stats, today, needs attention), insights below.
   Timeline and table stay as alternative views. Layout follows the real content width (container queries).
   Data: api/Punch → PKG_PUNCH. Who may see whom is decided in the DB
   (employee = self, HOD = own departments, TM_PUNCH_VIEW_ALL = everyone);
   hours, statuses and totals come ready from the API (PunchService), so the
   screen and both Excel files show the same numbers.
   ════════════════════════════════════════════════════════════════════════ */

type Status = 'OK' | 'LESS' | 'ODD' | 'NOPUNCH' | 'ONSITE' | 'PENDING' | 'LEAVE' | 'HOLIDAY' | 'OFF' | 'EXTRA' | 'NA';

interface PItem { time: string; minute: number; kind: 'IN' | 'OUT'; machineId?: string; projectCode?: string; }
interface PDay {
  date: string; day: number; dayName: string; isWorkingDay: boolean; isToday: boolean; holidayName?: string;
  leaveDays: number; targetHours: number; status: Status; isLate: boolean; needsAttention: boolean;
  punchCount: number; firstIn?: string; lastOut?: string; workedMinutes: number; spanMinutes: number;
  possibleMinutes: number; sites?: string; punches: PItem[];
}
interface PSummary {
  workedMinutes: number; expectedHours: number; workingDays: number; dailyTarget: number; daysPresent: number;
  lateDays: number; avgFirstInMinute?: number; extraDays: number; extraMinutes: number; leaveDays: number;
  issueDays: number; totalPunches: number; prevWorkedMinutes?: number; prevUpToDay?: number | null; lateAfter: string; lunchMinutes: number;
}
interface PEmp { empId: string; employeeName?: string; department?: string; designation?: string; dataTo?: string; }
interface PMonth { employee: PEmp; summary: PSummary; days: PDay[]; machines: { machineId?: string; projectCode?: string; punches: number; days: number }[]; }
interface PEmployee { empId: string; employeeName?: string; department?: string; designation?: string; isActive?: string; }

interface Seg { l: number; w: number; cls: string; }
interface CalCell { pad: boolean; d?: PDay; n?: number; cls?: string; p?: number; fut?: boolean; }

const STATUS: Record<Status, { label: string; c: string; b: string; icon: 'check' | 'alert' | 'minus' | 'x' | 'clock' | 'zap' }> = {
  OK:      { label: 'Complete',          c: '#059669', b: '#d1fae5', icon: 'check' },
  LESS:    { label: 'Less punches',      c: '#b45309', b: '#fef3c7', icon: 'alert' },
  ODD:     { label: 'Odd punches',       c: '#e11d48', b: '#ffe4e6', icon: 'alert' },
  NOPUNCH: { label: 'No punch',          c: '#e11d48', b: '#ffe4e6', icon: 'x' },
  ONSITE:  { label: 'On site now',       c: '#0891b2', b: '#cffafe', icon: 'clock' },
  PENDING: { label: 'Not punched yet',   c: '#64748b', b: '#f1f5f9', icon: 'clock' },
  LEAVE:   { label: 'Leave',             c: '#0284c7', b: '#e0f2fe', icon: 'minus' },
  HOLIDAY: { label: 'Holiday',           c: '#64748b', b: '#f1f5f9', icon: 'minus' },
  OFF:     { label: 'Weekly off',        c: '#64748b', b: '#f1f5f9', icon: 'minus' },
  EXTRA:   { label: 'Worked on off day', c: '#7c3aed', b: '#ede9fe', icon: 'zap' },
  NA:      { label: 'Before joining',    c: '#94a3b8', b: '#f8fafc', icon: 'minus' }
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

@Component({
  selector: 'app-punch-details',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './punch-details.component.html',
  // v7 "Calendar Board" (2026-12-09): one stylesheet; older looks in E:/tmp/punch-v4, -v5, -v6
  styleUrls: ['./punch-details.component.css']
})
export class PunchDetailsComponent implements OnInit, AfterViewInit, OnDestroy {

  private readonly api = inject(Api);
  private readonly zone = inject(NgZone);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;

  @ViewChild('ov') ovRef?: ElementRef<HTMLElement>;
  @ViewChild('palInput') palInput?: ElementRef<HTMLInputElement>;
  // the chart boxes only exist once data is in (*ngIf), so they are watched as they appear
  areaRef?: ElementRef<HTMLElement>;
  arrRef?: ElementRef<HTMLElement>;
  @ViewChild('areaBox') set areaBox(r: ElementRef<HTMLElement> | undefined) { this.areaRef = this.watch(this.areaRef, r); }
  @ViewChild('arrBox') set arrBox(r: ElementRef<HTMLElement> | undefined) { this.arrRef = this.watch(this.arrRef, r); }
  /** live "worked today" clock — written straight into the element every second, no change detection */
  private clockEl?: HTMLElement;
  @ViewChild('clock') set clockRef(r: ElementRef<HTMLElement> | undefined) { this.clockEl = r?.nativeElement; this.paintClock(); }

  readonly st = STATUS;
  readonly dows = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  // who
  scope: 'E' | 'H' | 'A' = 'E';
  viewerId = '';
  viewerName = '';
  departments: string[] = [];
  get canSearch(): boolean { return this.scope === 'A' || this.scope === 'H'; }

  // what
  empId: string | null = null;            // null = me
  y = 0;
  m = 0;                                  // 0..11
  data: PMonth | null = null;
  loading = false;
  error = '';
  private seq = 0;

  // view
  filter: 'all' | 'issue' | 'ok' = 'all';
  view: 'c' | 'g' | 't' = 'c';           // c = calendar board (default), g = timeline, t = table
  dark = false;
  motion = true;                          // portal "Animations & motion" switch (Theme Studio)
  cu = 1;                                 // count-up progress 0..1 for the big numbers
  quick: { y: number; m: number; t: string }[] = [];

  // computed after load
  shown: PDay[] = [];
  segs = new Map<string, Seg[]>();
  axis: { l: number; t: string }[] = [];
  private axFrom = 6 * 60;
  private axTo = 20 * 60;
  cal: CalCell[] = [];
  issues: PDay[] = [];
  focus: PDay | null = null;              // the "Today" card's day
  kDays: number[] = [];
  kIn: number[] = [];
  kExtra: number[] = [];
  kIss: number[] = [];
  donut: { c: string; dash: string; off: number; label: string; sub: string; pct: number }[] = [];
  arrStats = { e: '—', u: '—', l: '—' };
  /** hero "month pulse": one bar per day of the month (h = share of the plot height), target line at pulseT */
  pulse: { n: number; h: number; cls: string; d?: PDay; tip: string; lab: string }[] = [];
  pulseT = 0.8;
  pulseStats = { best: '—', bestDay: '', avg: '—', streak: 0 };

  // charts (drawn at real pixel size)
  area = { w: 600, h: 220, line: '', fill: '', pts: [] as { x: number; y: number; d: PDay }[], grid: [] as { y: number; t: string }[], xl: [] as { x: number; t: string }[] };
  arr = { w: 600, h: 220, bars: [] as { x: number; y: number; w: number; h: number; late: boolean; d: PDay }[], grid: [] as { y: number; t: string }[], lateY: 0, xl: [] as { x: number; t: string }[] };
  hov: { x: number; y: number; t: string; s: string } | null = null;
  xh: { x: number; t: string } | null = null;

  // palette + drawer
  palOpen = false;
  q = '';
  dept = '';
  results: PEmployee[] = [];
  palIdx = 0;
  searching = false;
  private qTimer: any;
  drawer: PDay | null = null;

  exporting = '';
  toastMsg = '';
  private toastTimer: any;
  private ro?: ResizeObserver;
  private mo?: MutationObserver;
  private moved = false;
  private raf = 0;
  private tick: any;
  private unPointer?: () => void;

  ngOnInit(): void {
    const now = new Date();
    this.y = now.getFullYear();
    this.m = now.getMonth();
    for (let i = 2; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); this.quick.push({ y: d.getFullYear(), m: d.getMonth(), t: MONTHS[d.getMonth()].slice(0, 3) }); }
    try { const v = localStorage.getItem('punchView'); this.view = v === 't' || v === 'g' ? v : 'c'; } catch { /* private mode */ }
    this.dark = document.body.classList.contains('dark-theme');
    this.motion = this.motionOn();
    this.mo = new MutationObserver(() => { this.dark = document.body.classList.contains('dark-theme'); this.cdr.detectChanges(); });
    this.mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });

    // charts are drawn at real pixel size: redraw whenever their box changes width (sidebar, rotate, resize)
    this.zone.runOutsideAngular(() => {
      let t: any;
      this.ro = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => this.drawCharts(), 90); });
      this.tick = setInterval(() => {
        this.paintClock();
        if (new Date().getSeconds() === 0 && this.isLive) this.cdr.detectChanges();   // ring + live bar once a minute
      }, 1000);
    });
    this.loadAccess();
    this.load();
  }

  ngAfterViewInit(): void {
    // Overlays live under <body> so no page container (isolation / transform / containment) can trap them under the header.
    const ov = this.ovRef?.nativeElement;
    if (ov) { document.body.appendChild(ov); this.moved = true; }
    this.pointerFx();
  }

  /** Soft cursor light on the cards (--mx/--my + .lit).
      Mouse only, outside Angular (no change detection), one listener for the whole page. */
  private pointerFx(): void {
    const root = this.host.nativeElement;
    let cur: HTMLElement | null = null;
    const clear = (el: HTMLElement | null) => { if (!el) return; el.classList.remove('lit'); el.style.removeProperty('--rx'); el.style.removeProperty('--ry'); };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = (e.target as Element | null)?.closest?.('.pd-card, .pd-hero') as HTMLElement | null;
      if (el !== cur) { clear(cur); cur = el; }
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      el.style.setProperty('--mx', `${x.toFixed(0)}px`);
      el.style.setProperty('--my', `${y.toFixed(0)}px`);
      el.classList.add('lit');
    };
    const leave = () => { clear(cur); cur = null; };
    this.zone.runOutsideAngular(() => {
      root.addEventListener('pointermove', move, { passive: true });
      root.addEventListener('pointerleave', leave);
    });
    this.unPointer = () => { root.removeEventListener('pointermove', move); root.removeEventListener('pointerleave', leave); };
  }

  ngOnDestroy(): void {
    this.ro?.disconnect();
    this.mo?.disconnect();
    if (this.moved) this.ovRef?.nativeElement.remove();
    clearTimeout(this.qTimer);
    clearTimeout(this.toastTimer);
    clearInterval(this.tick);
    this.unPointer?.();
    cancelAnimationFrame(this.raf);
    document.body.style.overflow = '';
  }

  private watch(old: ElementRef<HTMLElement> | undefined, now: ElementRef<HTMLElement> | undefined): ElementRef<HTMLElement> | undefined {
    if (old?.nativeElement !== now?.nativeElement) {
      if (old) this.ro?.unobserve(old.nativeElement);
      if (now) this.ro?.observe(now.nativeElement);
    }
    return now;
  }

  /** Motion follows the portal's own "Animations & motion" switch (Theme Studio), like the sidebar does.
      The Windows "Animation effects" setting is NOT used: many office PCs have it off by default,
      which silently froze this whole page. Anyone who wants it still turns motion off in the portal. */
  private motionOn(): boolean {
    const lc = document.querySelector('.layout-container');
    return !lc || lc.classList.contains('th-motion');
  }

  /** numbers roll up from 0 after every load (skipped when motion is off) */
  private countUp(): void {
    cancelAnimationFrame(this.raf);
    this.motion = this.motionOn();
    if (!this.motion) { this.cu = 1; return; }
    this.cu = 0;
    const t0 = performance.now(), D = 1200;
    this.zone.runOutsideAngular(() => {
      const step = (t: number) => {
        const p = Math.min(1, (t - t0) / D);
        this.cu = 1 - Math.pow(1 - p, 4);
        this.cdr.detectChanges();
        if (p < 1) this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
    });
  }
  /** value scaled by the count-up */
  ct(v: number | null | undefined): number { return Math.round((v || 0) * this.cu); }

  // ── loading ─────────────────────────────────────────────────────────────
  private async loadAccess(): Promise<void> {
    try {
      const res = await firstValueFrom(this.api.getPunchAccess());
      if (res?.success && res.data) {
        this.scope = res.data.scope || 'E';
        this.viewerId = res.data.viewerId || '';
        this.viewerName = res.data.employeeName || '';
        this.departments = res.data.departments || [];
      }
    } catch { /* stays employee */ }
  }

  async load(): Promise<void> {
    const my = ++this.seq;
    this.loading = true;
    this.error = '';
    try {
      const res = await firstValueFrom(this.api.getPunchMonth({ employeeId: this.empId, year: this.y, month: this.m + 1 }));
      if (my !== this.seq) return;
      if (res?.success && res.data) {
        this.data = res.data as PMonth;
        this.build();
        this.countUp();
      } else {
        this.data = null;
        this.error = res?.message || 'Could not load punches.';
      }
    } catch (e: any) {
      if (my !== this.seq) return;
      this.data = null;
      this.error = e?.error?.message || e?.message || 'Could not load punches. Please try again.';
    } finally {
      if (my === this.seq) {
        this.loading = false;
        setTimeout(() => this.drawCharts());
      }
    }
  }

  // ── month navigation ────────────────────────────────────────────────────
  get monthLabel(): string { return `${MONTHS[this.m]} ${this.y}`; }
  get monthName(): string { return MONTHS[this.m]; }
  get prevMonthName(): string { return MONTHS[(this.m + 11) % 12]; }
  get isCurrentMonth(): boolean { const n = new Date(); return n.getFullYear() === this.y && n.getMonth() === this.m; }
  get canNext(): boolean { const n = new Date(); return this.y < n.getFullYear() || (this.y === n.getFullYear() && this.m < n.getMonth()); }
  get monthIdx(): number { return this.quick.findIndex(q => q.y === this.y && q.m === this.m); }
  get monthShort(): string { return `${MONTHS[this.m].slice(0, 3)} ${this.y}`; }
  get filterIdx(): number { return this.filter === 'all' ? 0 : this.filter === 'issue' ? 1 : 2; }
  shift(by: number): void {
    const d = new Date(this.y, this.m + by, 1);
    if (by > 0 && !this.canNext) return;
    this.y = d.getFullYear(); this.m = d.getMonth();
    this.load();
  }
  pick(y: number, m: number): void { if (y === this.y && m === this.m) return; this.y = y; this.m = m; this.load(); }

  // ── building the view ───────────────────────────────────────────────────
  private build(): void {
    const d = this.data!;
    const days = d.days;

    // timeline axis: whole hours around the earliest In / latest Out of the month (at least 06:00–20:00)
    let lo = 6 * 60, hi = 20 * 60;
    for (const x of days) for (const p of x.punches) { lo = Math.min(lo, Math.floor(p.minute / 60) * 60); hi = Math.max(hi, Math.ceil((p.minute + 1) / 60) * 60); }
    const nowMin = this.nowMinute();
    if (days.some(x => x.isToday && x.status === 'ONSITE')) hi = Math.max(hi, Math.ceil((nowMin + 1) / 60) * 60);
    this.axFrom = lo; this.axTo = hi;
    const span = hi - lo;
    const step = span > 16 * 60 ? 240 : 120;
    this.axis = [];
    for (let t = lo; t <= hi; t += step) this.axis.push({ l: (t - lo) / span * 100, t: this.hm(t) });

    this.segs.clear();
    for (const x of days) {
      const s: Seg[] = [];
      const ps = x.punches;
      const cls = x.status === 'EXTRA' ? 'ot' : '';
      for (let i = 0; i + 1 < ps.length; i += 2) s.push(this.seg(ps[i].minute, ps[i + 1].minute, cls));
      if (ps.length % 2 === 1) {
        const last = ps[ps.length - 1].minute;
        if (x.isToday) s.push(this.seg(last, Math.max(last + 5, nowMin), 'live'));
        else s.push(this.seg(last, last + 20, 'open'));
      }
      this.segs.set(x.date, s);
    }

    this.issues = days.filter(x => x.needsAttention);
    this.applyFilter();

    // the "Today" card: today when it is in this month, else the latest day with punches
    this.focus = days.find(x => x.isToday) || [...days].reverse().find(x => x.punchCount > 0) || null;

    // calendar (weeks start on Sunday)
    const first = new Date(this.y, this.m, 1);
    const last = new Date(this.y, this.m + 1, 0).getDate();
    const maxW = Math.max(1, ...days.map(x => x.workedMinutes));
    const byNum = new Map(days.map(x => [x.day, x]));
    this.cal = [];
    for (let i = 0; i < first.getDay(); i++) this.cal.push({ pad: true });
    for (let n = 1; n <= last; n++) {
      const x = byNum.get(n);
      if (!x) { this.cal.push({ pad: false, n, fut: true, cls: 'fut' }); continue; }
      let cls = '';
      if (x.status === 'EXTRA') cls = 'ot';
      else if (x.workedMinutes > 0) cls = 'hv';
      else if (x.status === 'LEAVE') cls = 'lv';
      else if (x.status === 'OFF' || x.status === 'HOLIDAY' || x.status === 'NA') cls = 'off';
      if (x.needsAttention) cls += ' bad';
      if (x.isToday) cls += ' td';
      this.cal.push({ pad: false, n, d: x, cls, p: Math.round(35 + 65 * x.workedMinutes / maxW) });
    }

    // hero month pulse: every day of the month, bar height against 1.25 × the daily target
    const tgt = Math.max(60, (d.summary.dailyTarget || 9) * 60);
    const scale = Math.max(tgt * 1.25, maxW);
    this.pulseT = tgt / scale;
    const mon = MONTHS[this.m].slice(0, 3);
    this.pulse = [];
    for (let n = 1; n <= last; n++) {
      const x = byNum.get(n);
      const lab = n === 1 || n % 5 === 0 ? String(n) : '';
      if (!x) { this.pulse.push({ n, h: 0, cls: 'fut', tip: `${n} ${mon} · still to come`, lab }); continue; }
      let cls = x.status === 'EXTRA' ? 'ot' : x.workedMinutes > 0 ? (x.workedMinutes >= tgt ? 'w full' : 'w')
              : x.status === 'LEAVE' ? 'lv' : (x.status === 'OFF' || x.status === 'HOLIDAY' || x.status === 'NA') ? 'off' : 'z';
      if (x.status === 'ONSITE') cls += ' live';
      if (x.needsAttention) cls += ' bad';
      if (x.isToday) cls += ' td';
      const what = x.workedMinutes > 0 ? `${this.dur(x.workedMinutes)} h` : STATUS[x.status].label;
      this.pulse.push({ n, h: Math.min(1, x.workedMinutes / scale), cls, d: x, tip: `${this.dateShort(x.date)} · ${what}`, lab });
    }
    const worked = days.filter(x => x.workedMinutes > 0);
    const best = worked.reduce<PDay | null>((a, b) => (!a || b.workedMinutes > a.workedMinutes ? b : a), null);
    let streak = 0;
    for (let i = days.length - 1; i >= 0; i--) {
      const x = days[i];
      if (x.isToday && (x.status === 'ONSITE' || x.status === 'PENDING')) continue;   // today is still running
      if (!x.isWorkingDay || x.status === 'LEAVE' || x.status === 'HOLIDAY' || x.status === 'OFF') continue;
      if (x.status === 'OK') streak++; else break;
    }
    this.pulseStats = {
      best: best ? this.dur(best.workedMinutes) : '—',
      bestDay: best ? this.dateShort(best.date) : '',
      avg: worked.length ? this.dur(worked.reduce((a, b) => a + b.workedMinutes, 0) / worked.length) : '—',
      streak
    };

    // KPI mini bars
    const work = days.filter(x => x.isWorkingDay && x.status !== 'NA');
    this.kDays = work.map(x => (x.punchCount > 0 && x.leaveDays < 1 ? 1 : 0));
    const ins = work.filter(x => x.punchCount > 0 && x.leaveDays < 1).map(x => x.punches[0].minute);
    const inLo = Math.min(...ins, 9999), inHi = Math.max(...ins, 0);
    this.kIn = work.map(x => (x.punchCount > 0 && x.leaveDays < 1 ? 0.25 + 0.75 * (inHi > inLo ? (x.punches[0].minute - inLo) / (inHi - inLo) : 0.5) : 0));
    const maxE = Math.max(1, ...days.map(x => (x.status === 'EXTRA' ? x.workedMinutes : 0)));
    this.kExtra = days.map(x => (x.status === 'EXTRA' ? 0.2 + 0.8 * x.workedMinutes / maxE : 0));
    this.kIss = days.map(x => (x.needsAttention ? 1 : 0));

    // machines donut
    const tot = Math.max(1, d.machines.reduce((a, b) => a + b.punches, 0));
    const colors = ['#14b8a6', '#8b5cf6', '#f59e0b', '#0ea5e9', '#f43f5e', '#84cc16'];
    const C = 2 * Math.PI * 62;
    let acc = 0;
    this.donut = d.machines.slice(0, 6).map((k, i) => {
      const frac = k.punches / tot;
      const seg = { c: colors[i % colors.length], dash: `${Math.max(0, frac * C - 2)} ${C}`, off: -acc * C, pct: Math.round(frac * 100),
                    label: `Machine ${k.machineId ?? '?'}${k.projectCode ? ' · ' + k.projectCode : ''}`, sub: `${k.punches} punches · ${k.days} day${k.days === 1 ? '' : 's'}` };
      acc += frac;
      return seg;
    });

    // arrival stats
    if (ins.length) {
      const sorted = [...ins].sort((a, b) => a - b);
      this.arrStats = { e: this.hm(sorted[0]), u: this.hm(sorted[Math.floor(sorted.length / 2)]), l: this.hm(sorted[sorted.length - 1]) };
    } else {
      this.arrStats = { e: '—', u: '—', l: '—' };
    }
  }

  private seg(a: number, b: number, cls: string): Seg {
    const span = this.axTo - this.axFrom;
    const l = Math.max(0, (a - this.axFrom) / span * 100);
    const r = Math.min(100, (b - this.axFrom) / span * 100);
    return { l, w: Math.max(0.8, r - l), cls };
  }

  applyFilter(): void {
    const days = this.data?.days ?? [];
    this.shown = this.filter === 'issue' ? days.filter(x => x.needsAttention)
               : this.filter === 'ok' ? days.filter(x => x.status === 'OK')
               : days;
  }
  setFilter(f: 'all' | 'issue' | 'ok'): void { this.filter = f; this.applyFilter(); }
  setView(v: 'c' | 'g' | 't'): void { this.view = v; try { localStorage.setItem('punchView', v); } catch { /* */ } }
  get viewIdx(): number { return this.view === 'c' ? 0 : this.view === 'g' ? 1 : 2; }
  /** calendar view keeps every day in place and fades the ones the filter leaves out */
  dim(x: PDay | undefined): boolean {
    if (!x || this.filter === 'all') return false;
    return this.filter === 'issue' ? !x.needsAttention : x.status !== 'OK';
  }
  readonly dowsLong = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  readonly stShort: Record<Status, string> = {
    OK: 'Complete', LESS: 'Short', ODD: 'Odd', NOPUNCH: 'No punch', ONSITE: 'On site', PENDING: 'Waiting',
    LEAVE: 'Leave', HOLIDAY: 'Holiday', OFF: 'Off', EXTRA: 'Off-day', NA: '—'
  };
  /** what a day card says when there are no punches */
  dayNote(x: PDay): string {
    return x.status === 'HOLIDAY' ? (x.holidayName || 'Holiday') : x.status === 'NOPUNCH' ? 'No punch recorded'
         : x.status === 'OFF' ? 'Weekly off' : x.status === 'NA' ? 'Before joining' : STATUS[x.status].label;
  }
  /** still inside right now (today, odd punch count) */
  isOpen(x: PDay): boolean { return x.isToday && x.punchCount % 2 === 1; }
  /** worked minutes for a day card; today's open stint counts up to now */
  dayWorked(x: PDay): number {
    return this.isOpen(x) ? x.workedMinutes + Math.max(0, this.nowMinute() - x.punches[x.punchCount - 1].minute) : x.workedMinutes;
  }
  dayIcon(x: PDay): string {
    return ({ LEAVE: 'fa-plane-departure', HOLIDAY: 'fa-star', OFF: 'fa-mug-hot', NOPUNCH: 'fa-circle-exclamation', PENDING: 'fa-clock', NA: 'fa-minus' } as Record<string, string>)[x.status] || 'fa-circle';
  }
  /** ring in the side panel: worked vs month target, r = 72 */
  get ringOff(): number { return 452.4 * (1 - this.ct(this.workedPct) / 100); }
  get countOk(): number { return this.data?.days.filter(x => x.status === 'OK').length ?? 0; }

  // ── charts ──────────────────────────────────────────────────────────────
  drawCharts(): void {
    if (!this.data) return;
    const days = this.data.days;

    // hours per day (present days only, so a missing day does not spike the line to zero)
    const a = this.areaRef?.nativeElement.querySelector('.pd-area-plot') as HTMLElement | null;
    if (a) {
      const W = Math.max(240, a.clientWidth), H = Math.max(160, a.clientHeight);
      const padL = 30, padR = 10, padT = 12, padB = 22;
      const pres = days.filter(x => x.workedMinutes > 0);
      const maxH = Math.max(10, Math.ceil(Math.max(...pres.map(x => x.workedMinutes / 60), 0) / 2) * 2);
      const X = (i: number) => padL + (pres.length <= 1 ? (W - padL - padR) / 2 : i * (W - padL - padR) / (pres.length - 1));
      const Y = (h: number) => padT + (1 - h / maxH) * (H - padT - padB);
      const pts = pres.map((d, i) => ({ x: X(i), y: Y(d.workedMinutes / 60), d }));
      let line = '';
      pts.forEach((p, i) => {
        if (i === 0) { line = `M${p.x},${p.y}`; return; }
        const q = pts[i - 1]; const cx = (q.x + p.x) / 2;
        line += ` C${cx},${q.y} ${cx},${p.y} ${p.x},${p.y}`;
      });
      const fill = pts.length ? `${line} L${pts[pts.length - 1].x},${Y(0)} L${pts[0].x},${Y(0)} Z` : '';
      const grid = [0, maxH / 2, maxH].map(h => ({ y: Y(h), t: `${h}h` }));
      const every = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor(W / 46))));
      const xl = pts.filter((_, i) => i % every === 0 || i === pts.length - 1).map(p => ({ x: p.x, t: String(p.d.day) }));
      this.area = { w: W, h: H, line, fill, pts, grid, xl };
    }

    // arrival time per working day
    const b = this.arrRef?.nativeElement;
    if (b) {
      const W = Math.max(240, b.clientWidth), H = Math.max(180, b.clientHeight || 220);
      const padL = 40, padR = 8, padT = 14, padB = 22;
      const list = days.filter(x => x.isWorkingDay && x.punchCount > 0 && x.leaveDays < 1);
      const lateMin = this.lateAfterMin;
      const mins = list.map(x => x.punches[0].minute);
      const lo = Math.floor((Math.min(lateMin - 30, ...mins) - 5) / 15) * 15;
      const hi = Math.ceil((Math.max(lateMin + 15, ...mins) + 5) / 15) * 15;
      const Y = (m: number) => padT + (1 - (m - lo) / (hi - lo)) * (H - padT - padB);
      const slot = (W - padL - padR) / Math.max(1, list.length);
      const bw = Math.max(4, Math.min(26, slot * 0.6));
      const bars = list.map((d, i) => {
        const x = padL + slot * i + (slot - bw) / 2;
        const y = Y(d.punches[0].minute);
        return { x, y, w: bw, h: Math.max(3, Y(lo) - y), late: d.isLate, d };
      });
      const grid = [];
      const gstep = (hi - lo) > 120 ? 60 : (hi - lo) > 60 ? 30 : 15;
      for (let m = Math.ceil(lo / gstep) * gstep; m <= hi; m += gstep) grid.push({ y: Y(m), t: this.hm(m) });
      const every = Math.max(1, Math.ceil(list.length / Math.max(2, Math.floor(W / 40))));
      const xl = bars.filter((_, i) => i % every === 0).map(r => ({ x: r.x + r.w / 2, t: String(r.d.day) }));
      this.arr = { w: W, h: H, bars, grid, lateY: Y(lateMin), xl };
    }
    this.cdr.detectChanges();
  }

  showHov(ev: MouseEvent, p: { x: number; y: number; d: PDay }): void {
    this.hov = { x: p.x, y: p.y, t: this.dur(p.d.workedMinutes), s: `${p.d.dayName} ${p.d.day} · ${this.st[p.d.status].label}` };
  }

  onRowsMove(ev: MouseEvent, box: HTMLElement): void {
    const track = box.querySelector('.pd-tk') as HTMLElement | null;
    if (!track) return;
    const r = track.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right) { this.xh = null; return; }
    const m = this.axFrom + (ev.clientX - r.left) / r.width * (this.axTo - this.axFrom);
    this.xh = { x: ev.clientX - br.left, t: this.hm(Math.round(m)) };
  }

  // ── palette (HOD / view-all) ────────────────────────────────────────────
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && this.canSearch) { e.preventDefault(); this.openPal(); return; }
    if (e.key === 'Escape') { if (this.palOpen) this.closePal(); else if (this.drawer) this.closeDrawer(); return; }
    if (!this.palOpen) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.palIdx = Math.min(this.results.length - 1, this.palIdx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.palIdx = Math.max(0, this.palIdx - 1); }
    else if (e.key === 'Enter' && this.results[this.palIdx]) { e.preventDefault(); this.choose(this.results[this.palIdx]); }
  }

  openPal(): void {
    if (!this.canSearch) return;
    this.palOpen = true;
    document.body.style.overflow = 'hidden';
    if (!this.results.length) this.search();
    setTimeout(() => this.palInput?.nativeElement.focus(), 60);
  }
  closePal(): void { this.palOpen = false; if (!this.drawer) document.body.style.overflow = ''; }

  onQuery(): void { clearTimeout(this.qTimer); this.qTimer = setTimeout(() => this.search(), 250); }

  async search(): Promise<void> {
    this.searching = true;
    try {
      const res = await firstValueFrom(this.api.searchPunchEmployees({ text: this.q.trim() || null, department: this.dept || null }));
      this.results = res?.success ? (res.data || []) : [];
      this.palIdx = 0;
    } catch { this.results = []; }
    finally { this.searching = false; }
  }

  choose(e: PEmployee): void {
    this.empId = e.empId;
    this.closePal();
    this.load();
  }
  backToMe(): void { this.empId = null; this.load(); }
  get viewingOther(): boolean { return !!this.data && !!this.viewerId && this.data.employee.empId?.toUpperCase() !== this.viewerId.toUpperCase(); }

  // ── drawer ──────────────────────────────────────────────────────────────
  openDay(d: PDay | undefined | null): void {
    if (!d || d.status === 'NA') return;
    this.drawer = d;
    document.body.style.overflow = 'hidden';
  }
  closeDrawer(): void { this.drawer = null; if (!this.palOpen) document.body.style.overflow = ''; }
  gapAfter(d: PDay, i: number): number | null {
    // break between an Out and the next In
    const p = d.punches;
    return p[i].kind === 'OUT' && p[i + 1] ? p[i + 1].minute - p[i].minute : null;
  }

  // ── exports ─────────────────────────────────────────────────────────────
  get canExportDept(): boolean {
    const dep = this.data?.employee.department;
    if (!dep) return false;
    return this.scope === 'A' || (this.scope === 'H' && this.departments.some(x => x.toUpperCase() === dep.toUpperCase()));
  }

  async exportMonth(): Promise<void> {
    if (this.exporting) return;
    this.exporting = 'me';
    try {
      const r = await firstValueFrom(this.api.exportPunchMonth({ employeeId: this.empId, year: this.y, month: this.m + 1 }));
      this.save(r, `Punches_${this.data?.employee.empId}_${this.y}-${String(this.m + 1).padStart(2, '0')}.xlsx`);
      this.toast('Excel downloaded');
    } catch (e: any) { this.toast(await this.blobError(e)); }
    finally { this.exporting = ''; }
  }

  async exportDept(): Promise<void> {
    const dep = this.data?.employee.department;
    if (this.exporting || !dep) return;
    this.exporting = 'dept';
    this.toast(`Preparing ${dep} — one moment…`, 60000);
    try {
      const r = await firstValueFrom(this.api.exportPunchDepartment({ department: dep, year: this.y, month: this.m + 1 }));
      this.save(r, `Punches_${dep}_${this.y}-${String(this.m + 1).padStart(2, '0')}.xlsx`);
      this.toast(`${dep} Excel downloaded`);
    } catch (e: any) { this.toast(await this.blobError(e)); }
    finally { this.exporting = ''; }
  }

  private save(r: HttpResponse<Blob>, fallback: string): void {
    const cd = r.headers.get('content-disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    const name = m ? decodeURIComponent(m[1]) : fallback;
    const url = URL.createObjectURL(r.body as Blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  private async blobError(e: any): Promise<string> {
    try {
      if (e?.error instanceof Blob) { const j = JSON.parse(await e.error.text()); return j?.message || 'Export failed.'; }
    } catch { /* not JSON */ }
    return e?.message || 'Export failed.';
  }

  toast(msg: string, ms = 2600): void {
    this.toastMsg = msg;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastMsg = ''; this.cdr.detectChanges(); }, ms);
  }

  // ── helpers for the template ────────────────────────────────────────────
  get lateAfterMin(): number { const t = this.data?.summary.lateAfter || '08:05'; const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); }
  nowMinute(): number { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); }
  hm(min: number | null | undefined): string { if (min == null) return '—'; const m = Math.max(0, Math.round(min)); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  dur(min: number | null | undefined): string { const m = Math.max(0, Math.round(min || 0)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; }
  hours(min: number): number { return Math.floor(Math.max(0, min) / 60); }
  mins(min: number): string { return String(Math.max(0, min) % 60).padStart(2, '0'); }
  initials(name?: string | null): string { const p = (name || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase(); }
  /** department as people write it: short codes (IT, HR, QAQC) stay upper case */
  deptName(s?: string | null): string { const t = (s || '').trim(); return t.length <= 4 ? t.toUpperCase() : this.title(t); }
  /** Title Case, but known short codes (IT, HR, QA/QC, HSE…) stay upper case */
  title(s?: string | null): string {
    const keep = /^(IT|HR|QA|QC|HOD|CED|MEP|HSE|GM|AGM|PRO|IND|OM|UAE|KSA|II|III)$/;
    return (s || '').toLowerCase().replace(/[a-z0-9]+/gi, w => keep.test(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));
  }
  dateLong(iso: string): string { const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  dateShort(iso: string): string { const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }

  get topSite(): string | null { return this.data?.machines[0]?.projectCode || null; }
  get workedPct(): number { const s = this.data?.summary; return s && s.expectedHours > 0 ? Math.min(100, Math.round(s.workedMinutes / 60 / s.expectedHours * 100)) : 0; }
  get delta(): { up: boolean; pct: number } | null {
    const s = this.data?.summary;
    if (!s || !s.prevWorkedMinutes) return null;
    const pct = Math.round((s.workedMinutes - s.prevWorkedMinutes) / s.prevWorkedMinutes * 100);
    return { up: pct >= 0, pct: Math.abs(pct) };
  }

  // today ring
  get ring(): { worked: number; target: number; site: number; f1: number; f2: number } | null {
    const d = this.focus;
    if (!d) return null;
    let worked = d.workedMinutes;
    let site = d.spanMinutes;
    if (d.isToday && d.punchCount % 2 === 1) {
      const now = this.nowMinute();
      worked += Math.max(0, now - d.punches[d.punchCount - 1].minute);
      site = Math.max(0, now - d.punches[0].minute);
    }
    const target = Math.max(60, (d.targetHours || this.data?.summary.dailyTarget || 8) * 60);
    return { worked, target, site, f1: Math.min(1, worked / target), f2: Math.min(1, site / (target + 120)) };
  }

  times(x: PDay): string { return x.punches.slice(0, 6).map(p => p.time.slice(0, 5)).join(' · '); }

  /** name on the hero before the month has loaded (error / first load) */
  get whoName(): string { return this.title(this.data?.employee.employeeName || this.viewerName) || this.data?.employee.empId || this.viewerId || ''; }

  /** today is running: odd punch count = still inside */
  get isLive(): boolean { const d = this.focus; return !!d && d.isToday && d.punchCount % 2 === 1; }

  private paintClock(): void {
    const el = this.clockEl, d = this.focus;
    if (!el || !d || !this.isLive) return;
    const n = new Date();
    const nowS = n.getHours() * 3600 + n.getMinutes() * 60 + n.getSeconds();
    const [h, mi, se] = d.punches[d.punchCount - 1].time.split(':').map(Number);
    const s = Math.max(0, d.workedMinutes * 60 + nowS - (h * 3600 + mi * 60 + (se || 0)));
    el.textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  /** minutes between a punch and the one before it (shown on Out punches) */
  stint(d: PDay, i: number): number | null { return d.punches[i].kind === 'OUT' && i > 0 ? d.punches[i].minute - d.punches[i - 1].minute : null; }

  trackDay = (_: number, d: PDay) => d.date;
  trackEmp = (_: number, e: PEmployee) => e.empId;
  trackIdx = (i: number) => i;
}
