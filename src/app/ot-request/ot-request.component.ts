import { Component, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import { Api } from '../services/api';
import {
  ALLOW_LABEL, Allow, BAR_GRID, BAR_TICKS, Bar, Hod, OtDay, OtRequest, POLICY, STAGE_LABEL, Stage,
  allowance, bar, checks, csvDownload, dateOf, dprMin, fmtLong, fmtStamp, hhmm, hm, hue, initials,
  mapHods, mapMyDays, monthOpen, stage, stageCls, titleCase, workMin,
  OtLogEntry, dprText, logCls, logLabel, mapLog
} from './ot-data';

/* ════════════════════════════════════════════════════════════════════════
   Form Services → OT Request — SUBMISSION ONLY (design: ot-request-v2).
   HOD and Operations approve on Approvals → OT Approvals (ot-approvals).
   Data comes from api/OtRequest (PKG_LEAVEFORM.SP_OT_*): the OT days of the
   month with live punches + DPR, and the request on each day.
   ════════════════════════════════════════════════════════════════════════ */

type Filter = 'all' | 'todo' | 'yes' | 'no';

interface CalCell { iso: string; d: number; pad: boolean; we: boolean; today: boolean; req: OtRequest | null; eligible: boolean; }

@Component({
  selector: 'app-ot-request',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './ot-request.component.html',
  styleUrls: ['./ot-shared.css', './ot-request.component.css', './ot-request-modern.css', './ot-hod-picker.css']
})
export class OtRequestComponent implements OnInit {

  private readonly api = inject(Api);

  hods: Hod[] = [];
  readonly policy = POLICY;
  readonly ticks = BAR_TICKS;
  readonly grid = BAR_GRID;
  readonly dows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  readonly weekend = [5, 6];                 // Friday, Saturday (Oman)
  readonly briefMax = 600;

  me = { id: '', name: '' };
  y = 0;
  m = 0;
  filter: Filter = 'all';
  q = '';
  view: 'cards' | 'table' = 'cards';

  days: OtDay[] = [];
  requests: OtRequest[] = [];

  detail: OtRequest | null = null;
  newOpen = false;
  policyOpen = false;
  form = { date: '', hodId: '', hour: '', brief: '', agree: false };
  errors: Record<string, string> = {};
  /** errors show live only after the first Submit */
  submitted = false;
  loading = false;
  saving = false;
  /** bumped on every load so a slow answer for a month you already left is ignored */
  private loadSeq = 0;

  ngOnInit(): void {
    this.me = this.readUser();
    const now = new Date();
    this.y = now.getFullYear();
    this.m = now.getMonth();
    try { this.view = localStorage.getItem('otView') === 'table' ? 'table' : 'cards'; } catch { /* private mode */ }
    this.loadHods();
    this.load();
  }

  private async loadHods(): Promise<void> {
    try {
      const res = await firstValueFrom(this.api.GetOtHods());
      if (res?.success) { this.hods = mapHods(res.data); }
    } catch { /* the HOD list stays empty; Submit then asks for an HOD */ }
  }

  /** GET my OT days + requests for the shown month */
  async load(): Promise<void> {
    const seq = ++this.loadSeq;
    this.loading = true;
    try {
      const res = await firstValueFrom(this.api.GetMyOtDays({ year: this.y, month: this.m + 1 }));
      if (seq !== this.loadSeq) { return; }
      if (!res?.success) { this.days = []; this.requests = []; this.toast(res?.message || 'Could not load your OT days', 'error'); return; }
      const s = mapMyDays(res.data, this.me);
      this.days = s.days;
      this.requests = s.requests;
    } catch (e) {
      if (seq !== this.loadSeq) { return; }
      this.days = []; this.requests = [];
      this.toast(this.errText(e, 'Could not load your OT days'), 'error');
    } finally {
      if (seq === this.loadSeq) { this.loading = false; }
    }
  }

  // ══ month ══════════════════════════════════════════════════════════════════

  get monthKey(): string { return `${this.y}-${String(this.m + 1).padStart(2, '0')}`; }
  get monthLabel(): string { return new Date(this.y, this.m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); }
  get isOpen(): boolean { return monthOpen(this.y, this.m); }
  get atCurrent(): boolean { const n = new Date(); return this.y === n.getFullYear() && this.m === n.getMonth(); }
  get payrollLabel(): string { return new Date(this.y, this.m + 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); }

  shiftMonth(step: number): void {
    const d = new Date(this.y, this.m + step, 1);
    if (d > new Date()) { return; }
    this.y = d.getFullYear();
    this.m = d.getMonth();
    this.detail = null;
    this.load();
  }

  // ══ data for the month ═════════════════════════════════════════════════════

  get monthReqs(): OtRequest[] { return this.requests.filter(r => r.date.startsWith(this.monthKey)).sort((a, b) => a.date.localeCompare(b.date)); }

  get kpi() {
    const all = this.monthReqs;
    const appr = all.filter(r => r.hod === 'APPROVED');
    const pct = all.length ? Math.round(appr.length / all.length * 100) : 0;
    return {
      count: all.length, hours: hhmm(all.reduce((s, r) => s + r.worked, 0)),
      approved: appr.length, pct, pending: all.filter(r => r.hod === 'PENDING').length,
      ring: 157.1 * (1 - pct / 100)
    };
  }

  get allow() {
    const live = this.monthReqs.filter(r => r.hod !== 'REJECTED' && r.ops !== 'REJECTED');
    const full = live.filter(r => allowance(r.punches) === 'full').length;
    const half = live.filter(r => allowance(r.punches) === 'half').length;
    const total = full + half * 0.5;
    const appr = live.filter(r => r.hod === 'APPROVED').reduce((s, r) => s + (allowance(r.punches) === 'full' ? 1 : 0.5), 0);
    return { full, half, total, appr, pct: total ? appr / total * 100 : 0 };
  }

  get cal(): CalCell[] {
    const first = new Date(this.y, this.m, 1).getDay();
    const count = new Date(this.y, this.m + 1, 0).getDate();
    const elig = new Set(this.days.map(d => d.date));
    const now = new Date();
    const cells: CalCell[] = [];
    for (let i = 0; i < first; i++) { cells.push({ iso: '', d: 0, pad: true, we: false, today: false, req: null, eligible: false }); }
    for (let d = 1; d <= count; d++) {
      const iso = `${this.monthKey}-${String(d).padStart(2, '0')}`;
      const wd = new Date(this.y, this.m, d).getDay();
      cells.push({
        iso, d, pad: false, we: this.weekend.includes(wd), req: this.activeReq(iso),
        today: now.getFullYear() === this.y && now.getMonth() === this.m && now.getDate() === d,
        eligible: elig.has(iso)
      });
    }
    return cells;
  }

  dayCls(c: CalCell): string {
    if (c.req) { const s = stage(c.req); return 'has ' + (s === 'done' || s === 'ops' ? 'ok' : s === 'hod' ? 'pend' : 'rej'); }
    return c.eligible && this.isOpen && this.dayOf(c.iso)?.canRequest !== false ? 'can' : '';
  }

  get counts() {
    const all = this.monthReqs;
    return { all: all.length, yes: all.filter(r => r.hod === 'APPROVED').length, no: all.filter(r => r.hod === 'PENDING').length, todo: this.todoDays.length };
  }

  /** Old page parity: OT days of the month you punched on but have not requested yet (Request button per day). */
  get todoDays(): OtDay[] {
    if (!this.isOpen) { return []; }
    return this.days
      .filter(d => d.canRequest && d.punches.length > 0 && !this.activeReq(d.date))
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  /** shown above the requests for "All" and "To request" (search narrows it by date / DPR text) */
  get todoShown(): OtDay[] {
    if (this.filter !== 'all' && this.filter !== 'todo') { return []; }
    const words = this.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.todoDays.filter(d => {
      const hay = `${d.date} ${d.special} ${d.tasks.map(t => t.name + ' ' + t.remark).join(' ')}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });
  }

  /** The days the form may pick: this month's OT days still open for a request. No punches = shown, not selectable. */
  get pickable(): { iso: string; label: string; ok: boolean; n: number; dow: string; d: string; mon: string; special: string; allow: string }[] {
    return this.days
      .filter(d => d.canRequest && (!this.activeReq(d.date) || this.activeReq(d.date)!.hod === 'REJECTED' || d.date === this.form.date))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(d => {
        const n = d.punches.length, dt = dateOf(d.date);
        const name = dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
        const what = d.special ? ' · ' + d.special : '';
        return {
          iso: d.date, ok: n > 0, n, special: d.special,
          dow: dt.toLocaleDateString('en-GB', { weekday: 'short' }), d: String(dt.getDate()), mon: dt.toLocaleDateString('en-GB', { month: 'short' }),
          allow: n ? allowance(d.punches) : 'none',
          label: `${name}${what} — ${n ? n + (n === 1 ? ' punch' : ' punches') : 'no punches'}`
        };
      });
  }
  /** day card click (the select it replaced did the same) */
  pickDay(iso: string, ok: boolean): void {
    if (!ok || iso === this.form.date) { return; }
    this.form.date = iso;
    this.form.hour = '';
    this.onDate();
  }
  /** form progress: day → hours → HOD → brief → confirm */
  get rqSteps(): { label: string; icon: string; done: boolean }[] {
    const f = this.form;
    return [
      { label: 'Day', icon: 'fa-calendar-day', done: !!f.date && !!this.picked?.punches.length },
      { label: 'Hours', icon: 'fa-clock', done: !!this.fromHHMM(f.hour) },
      { label: 'HOD', icon: 'fa-user-tie', done: !!f.hodId },
      { label: 'Brief', icon: 'fa-pen-nib', done: f.brief.trim().length >= 30 },
      { label: 'Confirm', icon: 'fa-circle-check', done: f.agree }
    ];
  }
  get rqPct(): number { const s = this.rqSteps; return Math.round(s.filter(x => x.done).length / s.length * 100); }
  get hodName(): string { return this.hods.find(h => h.id === this.form.hodId)?.name ?? ''; }

  // ── HOD picker (replaces a native <select>: inside the side sheet the browser opened its list upwards,
  //    cut off at the top of the screen, so most of the 40+ HODs could not be reached) ──
  hodOpen = false;
  hodQ = '';
  get hodPicked(): Hod | undefined { return this.hods.find(h => h.id === this.form.hodId); }
  /** suggested HOD first, then A–Z; the search matches name, ID or department */
  get hodShown(): Hod[] {
    const w = this.hodQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.hods
      .filter(h => { const hay = `${h.name} ${h.id} ${h.depts}`.toLowerCase(); return w.every(x => hay.includes(x)); })
      .sort((a, b) => (+b.isDefault - +a.isDefault) || a.name.localeCompare(b.name));
  }
  toggleHod(): void { this.hodOpen = !this.hodOpen; this.hodQ = ''; }
  pickHod(id: string): void { this.form.hodId = id; this.hodOpen = false; this.hodQ = ''; if (this.submitted) { this.validate(); } }
  /** Enter in the search box takes the first match */
  pickFirstHod(ev: Event): void { ev.preventDefault(); const h = this.hodShown[0]; if (h) { this.pickHod(h.id); } }
  tHod = (_: number, h: Hod): string => h.id;
  /** table view: the brief without the "• Category – Title:" lead-in it repeats from the Task column (full text stays in the tooltip) */
  briefShort(b: string): string {
    const lines = (b || '').split(/\n+/).map(l => l.replace(/^\s*[•\-*]\s*/, '').trim()).filter(Boolean);
    const out = lines.map(l => { const k = l.indexOf(': '); return k > 0 && k < 220 ? l.slice(k + 2).trim() : l; }).filter(Boolean);
    return out.join(' · ') || (b || '').trim();
  }
  dprLine(d: OtDay): string { return d.tasks.length ? d.tasks.map(t => t.name).join(' · ') : ''; }
  dprOf(d: OtDay): number { return dprMin(d.tasks); }

  get list(): OtRequest[] {
    const words = this.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (this.filter === 'todo') { return []; }
    return this.monthReqs.filter(r => {
      if (this.filter === 'yes' && r.hod !== 'APPROVED') { return false; }
      if (this.filter === 'no' && r.hod !== 'PENDING') { return false; }
      const hay = `${r.brief} ${r.task} ${r.date}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });
  }

  setView(v: 'cards' | 'table'): void { this.view = v; try { localStorage.setItem('otView', v); } catch { /* ignore */ } }

  // ══ calendar / detail ══════════════════════════════════════════════════════

  clickDay(c: CalCell): void {
    if (c.pad) { return; }
    if (c.req) { this.openDetail(c.req); return; }
    if (!c.eligible) { this.toast('OT can be requested for Saturdays and special working days only', 'info'); return; }
    if (!this.isOpen) { this.toast(`${this.monthLabel} is closed for new requests`, 'info'); return; }
    this.openNew(c.iso);
  }

  openDetail(r: OtRequest): void { this.detail = r; this.loadHistory(r); }
  closeDetail(): void { this.detail = null; }

  /** who did what to the open request (TS_STAFF_OT_LOG via GetRequest) */
  history: OtLogEntry[] = [];
  historyState: 'idle' | 'loading' | 'error' = 'idle';
  private historyFor = 0;
  private async loadHistory(r: OtRequest): Promise<void> {
    this.historyFor = r.id;
    this.history = [];
    if (!r.id) { this.historyState = 'idle'; return; }
    this.historyState = 'loading';
    try {
      const res = await firstValueFrom(this.api.GetOtRequest(r.id));
      if (this.historyFor !== r.id) { return; }
      this.history = res?.success ? mapLog(res.data?.log) : [];
      this.historyState = res?.success ? 'idle' : 'error';
    } catch {
      if (this.historyFor === r.id) { this.historyState = 'error'; }
    }
  }
  logLabel(a: string): string { return logLabel(a); }
  logCls(a: string): string { return logCls(a); }

  /** the old "Copy" on the task popup: the day's DPR as plain text */
  async copyDpr(r: OtRequest): Promise<void> {
    try { await navigator.clipboard.writeText(dprText(r)); this.toast('DPR copied', 'success'); }
    catch { this.toast('Could not copy — select the text instead', 'error'); }
  }

  /** cancel a request nobody has decided yet */
  async cancel(r: OtRequest): Promise<void> {
    const res = await Swal.fire({
      title: 'Cancel this request?', html: `${fmtLong(r.date)} · ${hhmm(r.worked)} logged.<br>You can request the day again while the month is open.`,
      icon: 'warning', showCancelButton: true, reverseButtons: true, focusCancel: true, confirmButtonText: 'Cancel request', cancelButtonText: 'Keep it',
      confirmButtonColor: '#d92d20', cancelButtonColor: '#64748b', theme: this.swalTheme()
    });
    if (!res.isConfirmed) { return; }
    try {
      const out = await firstValueFrom(this.api.CancelOtRequest({ requestId: r.id }));
      if (!out?.success) { this.toast(out?.message || 'Could not cancel the request', 'error'); return; }
    } catch (e) { this.toast(this.errText(e, 'Could not cancel the request'), 'error'); return; }
    this.detail = null;
    this.toast('Request cancelled', 'success');
    await this.load();
  }

  requestAgain(r: OtRequest): void {
    this.detail = null;
    this.openNew(r.date, r);
  }

  // ══ new request ════════════════════════════════════════════════════════════

  get minDate(): string { return `${this.monthKey}-01`; }
  get maxDate(): string {
    const last = `${this.monthKey}-${String(new Date(this.y, this.m + 1, 0).getDate()).padStart(2, '0')}`;
    const today = this.iso(new Date());
    return last < today ? last : today;
  }

  openNew(iso = '', from?: OtRequest): void {
    if (!this.isOpen) { this.toast(`${this.monthLabel} is closed for new requests`, 'info'); return; }
    // only a punched OT day of this month can be requested: nothing left = say so instead of an empty form
    if (!iso) {
      const first = this.pickable.find(p => p.ok);
      if (!first) {
        this.toast(`No punched Saturday or special working day left to request in ${this.monthLabel}`, 'info');
        return;
      }
      iso = first.iso;
    }
    this.submitted = false;
    this.errors = {};
    this.form = {
      date: iso, hodId: from?.hodId || this.lastHod() || this.hods.find(h => h.isDefault)?.id || '', hour: '', brief: from?.brief ?? '', agree: false
    };
    // a NEW request starts from the day's DPR (editable); "request again" keeps what was written before
    this.briefFromDpr = !from;
    this.onDate();
    this.newOpen = true;
  }
  closeNew(): void { this.newOpen = false; }

  /** true while the brief is the DPR text we filled in and the employee has not typed in it */
  briefFromDpr = false;
  onBriefInput(): void {
    this.briefFromDpr = false;
    if (this.submitted) { this.validate(); }
  }
  /** "Fill from DPR" button: put the day's DPR back into the brief */
  fillBriefFromDpr(): void {
    const text = this.dprBrief(this.picked);
    if (!text) { this.toast('No DPR logged for this day', 'info'); return; }
    this.form.brief = text;
    this.briefFromDpr = true;
    if (this.submitted) { this.validate(); }
  }
  /** the day's DPR as a brief: one line per activity — "Category – Task: remarks" */
  private dprBrief(d: OtDay | null): string {
    if (!d?.tasks.length) { return ''; }
    const text = d.tasks.map(t => {
      const head = [t.name, t.remark].map(s => (s || '').trim()).filter(Boolean).join(' – ');
      const note = (t.note || '').trim();
      return '• ' + (note && note.toLowerCase() !== head.toLowerCase() ? `${head}: ${note}` : head);
    }).join('\n');
    return text.length > this.briefMax ? text.slice(0, this.briefMax - 1) + '…' : text;
  }

  /** punches + DPR found for the chosen date */
  get picked(): OtDay | null { return this.dayOf(this.form.date); }
  get pickedSpecial(): string { return this.picked?.special ?? ''; }
  private dayOf(iso: string): OtDay | null { return this.days.find(d => d.date === iso) ?? null; }

  onDate(): void {
    const p = this.picked;
    if (p && p.punches.length >= 2 && !this.form.hour) { this.form.hour = this.toHHMM(workMin(p.punches)); }
    // new request, brief untouched: follow the chosen day's DPR
    if (this.briefFromDpr) { this.form.brief = this.dprBrief(p); }
    if (this.submitted) { this.validate(); }
  }

  validate(): boolean {
    const f = this.form, e: Record<string, string> = {};
    const p = this.picked;
    const eligible = !!p;
    const dup = this.activeReq(f.date);
    if (!f.date) { e['date'] = 'Choose the OT date.'; }
    else if (!eligible) { e['date'] = 'OT can be requested for Saturdays and special working days only.'; }
    else if (!p!.punches.length) { e['date'] = 'You have no punches on this day, so OT cannot be requested for it.'; }
    else if (dup && dup.hod !== 'REJECTED') { e['date'] = 'A request already exists for this date.'; }
    else if (!p || allowance(p.punches) === 'none') { e['date'] = 'Your punches for this day do not meet the minimum (4 hours with 2 punches).'; }
    else if (!dprMin(p.tasks)) { e['date'] = 'Log your DPR for this day first — it is mandatory.'; }
    const min = this.fromHHMM(f.hour);
    if (!min) { e['hour'] = 'Enter the hours you worked.'; } else if (min > 16 * 60) { e['hour'] = 'More than 16 hours in one day.'; }
    if (!f.hodId) { e['hod'] = 'Choose your HOD.'; }
    if (f.brief.trim().length < 30) { e['brief'] = 'Describe the work (at least 30 characters).'; }
    if (!f.agree) { e['agree'] = 'Please confirm to continue.'; }
    this.errors = e;
    return !Object.keys(e).length;
  }

  /** create the request (or send it again after an HOD rejection); the database makes the final checks */
  async submit(): Promise<void> {
    if (this.saving) { return; }
    this.submitted = true;
    if (!this.validate()) { return; }
    const again = !!this.activeReq(this.form.date);
    this.saving = true;
    try {
      const res = await firstValueFrom(this.api.SaveOtRequest({
        workDate: this.form.date, hodId: this.form.hodId, brief: this.form.brief.trim(), workedMin: this.fromHHMM(this.form.hour),
        baseUrl: document.baseURI          // for the link in the HOD e-mail
      }));
      if (!res?.success) { this.toast(res?.message || 'The request was not saved', 'error'); return; }
    } catch (e) {
      this.toast(this.errText(e, 'The request was not saved'), 'error');
      return;
    } finally {
      this.saving = false;
    }
    this.newOpen = false;
    this.toast(again ? 'Sent again to your HOD' : 'Request submitted — sent to your HOD', 'success');
    await this.load();
  }

  exportCsv(): void {
    csvDownload(`ot-requests-${this.monthKey}.csv`,
      ['Date', 'Day', 'Punches', 'Task', 'Worked', 'Status', 'Allowance (est.)', 'Brief', 'HOD', 'HOD remark', 'Operations remark'],
      this.list.map(r => [r.date, dateOf(r.date).toLocaleDateString('en-GB', { weekday: 'long' }), r.punches.join(' | '), r.task, hhmm(r.worked),
        STAGE_LABEL[stage(r)], ALLOW_LABEL[allowance(r.punches)], r.brief, r.hodName, r.hodRemark, r.opsRemark]));
  }

  // ══ view helpers ═══════════════════════════════════════════════════════════

  stageOf(r: OtRequest): Stage { return stage(r); }
  stageLabel(r: OtRequest): string { return STAGE_LABEL[stage(r)]; }
  stageClass(r: OtRequest): string { return stageCls(stage(r)); }
  allowOf(p: string[]): Allow { return allowance(p); }
  allowLabel(p: string[]): string { return ALLOW_LABEL[allowance(p)]; }
  allowClass(p: string[]): string { const a = allowance(p); return a === 'full' ? 'full' : a === 'half' ? 'info' : 'none'; }
  barOf(p: string[]): Bar { return bar(p); }
  checksOf(d: { punches: string[]; tasks: { name: string; remark: string; mins: number }[] }) { return checks(d.punches, d.tasks); }
  work(p: string[]): string { return hm(workMin(p)); }
  dpr(d: OtDay | OtRequest): number { return dprMin(d.tasks); }
  hm(min: number): string { return hm(min); }
  hhmm(min: number): string { return hhmm(min); }
  // trackBy: lists rebuilt on every change detection keep their DOM nodes, so entrance animations
  // play once instead of restarting (the flicker / "disappearing" cards)
  tIdx = (i: number): number => i;
  tIso = (_: number, p: { iso: string }): string => p.iso;
  tDate = (_: number, d: { date: string }): string => d.date;
  tKey = (_: number, d: { key: string }): string => d.key;
  tId = (_: number, r: { id: number }): number => r.id;

  long(iso: string): string { return fmtLong(iso); }
  short(iso: string): string { return dateOf(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }
  stamp(iso: string): string { return fmtStamp(iso); }
  ini(n: string): string { return initials(n); }
  hueOf(id: string): number { return hue(id); }
  dd(iso: string): string { return iso.slice(8, 10); }
  dow(iso: string): string { return this.dows[dateOf(iso).getDay()]; }
  monYr(iso: string): string { return dateOf(iso).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); }
  dayName(iso: string): string { return dateOf(iso).toLocaleDateString('en-GB', { weekday: 'long' }); }
  over(r: OtRequest): boolean { return r.worked > workMin(r.punches) + 30; }

  /** horizontal steps: Submitted → HOD → Operations → Paid */
  steps(r: OtRequest): { label: string; short: string; cls: string }[] {
    const s = stage(r);
    return [
      { label: 'Submitted', short: 'Submitted', cls: 'done' },
      { label: 'HOD approval', short: 'HOD', cls: s === 'hod' ? 'cur' : s === 'hod-rejected' ? 'bad' : 'done' },
      { label: 'Operations review', short: 'Operations', cls: s === 'ops' ? 'cur' : s === 'ops-rejected' ? 'bad' : s === 'done' ? 'done' : '' },
      { label: 'Paid with salary', short: 'Paid', cls: s === 'done' ? 'cur' : '' }
    ];
  }
  vsteps(r: OtRequest): { label: string; sub: string; cls: string }[] {
    const st = this.steps(r);
    const s = stage(r);
    const subs = [
      'Request submitted ' + fmtStamp(r.requestedOn),
      s === 'hod' ? 'Waiting for ' + r.hodName : s === 'hod-rejected' ? 'Rejected by ' + r.hodName : 'Approved by ' + r.hodName,
      s === 'ops' ? 'Operations checks punches & DPR' : s === 'ops-rejected' ? 'Rejected by Operations' : s === 'done' ? 'Confirmed by Operations' : 'After HOD approval',
      'With the ' + new Date(dateOf(r.date).getFullYear(), dateOf(r.date).getMonth() + 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + ' salary'
    ];
    return st.map((x, i) => ({ ...x, sub: subs[i] }));
  }

  canCancel(r: OtRequest): boolean { return r.canCancel ?? (r.hod === 'PENDING' && monthOpen(dateOf(r.date).getFullYear(), dateOf(r.date).getMonth())); }
  canAgain(r: OtRequest): boolean {
    return r.hod === 'REJECTED' && (this.dayOf(r.date)?.canRequest ?? monthOpen(dateOf(r.date).getFullYear(), dateOf(r.date).getMonth()));
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.hodOpen) { this.hodOpen = false; } else if (this.policyOpen) { this.policyOpen = false; } else if (this.newOpen) { this.newOpen = false; } else if (this.detail) { this.detail = null; }
  }

  // ══ utils ═════════════════════════════════════════════════════════════════

  private activeReq(iso: string): OtRequest | null { return this.requests.find(r => r.date === iso) ?? null; }
  private lastHod(): string { return [...this.requests].sort((a, b) => b.requestedOn.localeCompare(a.requestedOn))[0]?.hodId ?? ''; }
  private toHHMM(min: number): string { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }
  private fromHHMM(v: string): number { const m = /^(\d{1,2}):(\d{2})$/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : 0; }
  private iso(d: Date): string { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  private readUser(): { id: string; name: string } {
    try {
      const u = JSON.parse(localStorage.getItem('current_user') || '{}');
      return { id: (u.empId || u.employeeId || 'ITS48').toString().trim(), name: titleCase((u.employeeName || u.name || 'You').toString().trim()) };
    } catch { return { id: 'ITS48', name: 'You' }; }
  }
  private swalTheme(): 'dark' | 'light' { return document.body.classList.contains('dark-theme') ? 'dark' : 'light'; }
  private toast(title: string, icon: 'success' | 'info' | 'error'): void {
    Swal.fire({ toast: true, position: 'top-end', icon, title, showConfirmButton: false, timer: icon === 'error' ? 4500 : 2600, timerProgressBar: true, theme: this.swalTheme() });
  }
  /** the message the API sent with an error status, else a plain fallback */
  private errText(e: any, fallback: string): string {
    return (e?.error?.message || e?.error?.Message || (typeof e?.error === 'string' && e.error.length < 160 ? e.error : '') || fallback).toString();
  }
}
