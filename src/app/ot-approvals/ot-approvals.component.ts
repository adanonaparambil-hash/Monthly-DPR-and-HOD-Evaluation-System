import { Component, HostListener, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';
import { Api } from '../services/api';
import {
  ALLOW_LABEL, BAR_GRID, BAR_TICKS, Bar, OtLogEntry, OtRequest, STAGE_LABEL, allowance, bar, checks, csvDownload, dateOf, dprMin, dprText,
  fmtLong, fmtShort, fmtStamp, hhmm, hm, hodCloseText, hodOpen, hue, initials, logCls, logLabel, mapLog, mapQueue, stage, stageCls, titleCase, workMin
} from '../ot-request/ot-data';

/* ════════════════════════════════════════════════════════════════════════
   Approvals → OT Approvals — one listing screen for both approval steps.
     HOD queue        : requests where I am the chosen HOD (or his proxy)
     Operations queue : requests every HOD has approved
   Data and decisions go through api/OtRequest. The database says which queue
   a person works (GetAccess) and what he may do with each request
   (canAct / canRevert), so the screen never decides that itself.
   ════════════════════════════════════════════════════════════════════════ */

type Queue = 'hod' | 'ops';
type Status = 'pending' | 'approved' | 'rejected' | 'all';
/** one work date in the list view: a header (calendar tile, totals) over its request cards */
interface DayGroup { date: string; wk: string; day: string; mon: string; special: string; rows: OtRequest[]; mins: number; pending: number; }

@Component({
  selector: 'app-ot-approvals',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './ot-approvals.component.html',
  styleUrls: ['../ot-request/ot-shared.css', './ot-approvals.component.css', './ot-approvals-modern.css', './ot-approvals-sheet.css', './ot-approvals-v2.css']
})
export class OtApprovalsComponent implements OnInit {

  readonly ticks = BAR_TICKS;
  readonly grid = BAR_GRID;

  private readonly api = inject(Api);

  me = { id: '', name: '' };
  /** from the database (GetAccess): HOD queue and/or Operations approver */
  roles = { hod: false, ops: false };
  queue: Queue = 'hod';
  status: Status = 'pending';
  q = '';
  /** department filter ('' = all) — list, counts, CSV and the Operations month report follow it */
  dept = '';
  y = 0;
  m = 0;

  items: OtRequest[] = [];
  selected = new Set<number>();
  detail: OtRequest | null = null;
  loading = false;
  busy = false;
  /** no queue for this person — shown instead of an empty list */
  noAccess = false;
  private loadSeq = 0;

  async ngOnInit(): Promise<void> {
    this.me = this.readUser();
    const now = new Date();
    this.y = now.getFullYear();
    this.m = now.getMonth();
    this.loading = true;
    try {
      const res = await firstValueFrom(this.api.GetOtAccess());
      if (res?.success && res.data) {
        this.roles = { hod: res.data.isHod === 'Y', ops: res.data.isOps === 'Y' };
      }
    } catch (e) { this.toast(this.errText(e, 'Could not check your approval access'), 'error'); }
    this.noAccess = !this.roles.hod && !this.roles.ops;
    this.queue = this.roles.hod ? 'hod' : 'ops';
    if (this.noAccess) { this.loading = false; return; }
    await this.load();
  }

  /** The queue to show. Kept as a method so a switch for people who are both HOD and Operations is a one-line addition. */
  async setQueue(q: Queue): Promise<void> {
    if (q === this.queue || (q === 'hod' ? !this.roles.hod : !this.roles.ops)) { return; }
    this.queue = q;
    this.selected.clear();
    this.dept = '';
    await this.load();
  }

  /** GET the queue for the shown month */
  async load(): Promise<void> {
    const seq = ++this.loadSeq;
    this.loading = true;
    try {
      const res = await firstValueFrom(this.api.GetOtQueue({ queue: this.queue === 'hod' ? 'H' : 'O', year: this.y, month: this.m + 1 }));
      if (seq !== this.loadSeq) { return; }
      if (!res?.success) { this.items = []; this.toast(res?.message || 'Could not load the requests', 'error'); return; }
      this.items = mapQueue(res.data);
      if (this.dept && !this.departments.some(d => d.key === this.dept)) { this.dept = ''; }
      const ids = new Set(this.items.map(r => r.id));
      [...this.selected].forEach(id => { if (!ids.has(id)) { this.selected.delete(id); } });
    } catch (e) {
      if (seq !== this.loadSeq) { return; }
      this.items = [];
      this.toast(this.errText(e, 'Could not load the requests'), 'error');
    } finally {
      if (seq === this.loadSeq) { this.loading = false; }
    }
  }

  // ══ month ══════════════════════════════════════════════════════════════════

  get monthKey(): string { return `${this.y}-${String(this.m + 1).padStart(2, '0')}`; }
  get monthLabel(): string { return new Date(this.y, this.m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); }
  get atCurrent(): boolean { const n = new Date(); return this.y === n.getFullYear() && this.m === n.getMonth(); }
  /** HOD queue: decisions on this month are closed (the database enforces it; this only explains it) */
  get hodLocked(): boolean { return this.queue === 'hod' && !hodOpen(this.y, this.m); }
  get hodCloseText(): string { return hodCloseText(this.y, this.m); }
  /** HOD queue, still open: closes on the 25th of next month */
  get hodClosesSoon(): boolean { return this.queue === 'hod' && !this.hodLocked && !this.atCurrent; }
  shiftMonth(step: number): void {
    const d = new Date(this.y, this.m + step, 1);
    if (d > new Date()) { return; }
    this.y = d.getFullYear();
    this.m = d.getMonth();
    this.selected.clear();
    this.detail = null;
    this.load();
  }

  // ══ queues ═════════════════════════════════════════════════════════════════

  setStatus(s: Status): void { this.status = s; this.selected.clear(); }

  /** everything in the loaded queue for the month, before the status filter (the database already scoped it to this person) */
  private base(_q: Queue): OtRequest[] {
    return this.monthItems
      .filter(r => !this.dept || this.deptKey(r.dept) === this.dept)
      .sort((a, b) => a.date.localeCompare(b.date) || a.empName.localeCompare(b.empName));
  }
  private get monthItems(): OtRequest[] { return this.items.filter(r => r.date.startsWith(this.monthKey)); }
  get monthTotal(): number { return this.monthItems.length; }
  private deptKey(d: string): string { return (d || '').trim().toUpperCase() || '—'; }

  /** departments in this month's queue, with how many requests (pending first in the label) */
  get departments(): { key: string; label: string; n: number; pending: number }[] {
    const m = new Map<string, { key: string; label: string; n: number; pending: number }>();
    for (const r of this.monthItems) {
      const k = this.deptKey(r.dept);
      const e = m.get(k) ?? { key: k, label: r.dept || 'No department', n: 0, pending: 0 };
      e.n++;
      if (this.stateIn(this.queue, r) === 'pending') { e.pending++; }
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
  setDept(k: string): void { this.dept = k; this.selected.clear(); }
  get deptLabel(): string { return this.departments.find(d => d.key === this.dept)?.label ?? ''; }

  /** hero summary for the shown department / month */
  get stats(): { pending: number; people: number; hours: string; done: number } {
    const b = this.base(this.queue);
    return {
      pending: b.filter(r => this.stateIn(this.queue, r) === 'pending').length,
      people: new Set(b.map(r => r.empId)).size,
      hours: hhmm(b.reduce((s, r) => s + r.worked, 0)),
      done: b.length ? Math.round(b.filter(r => this.stateIn(this.queue, r) !== 'pending').length / b.length * 100) : 0
    };
  }

  stateIn(q: Queue, r: OtRequest): Status {
    const s = q === 'hod' ? r.hod : r.ops;
    return s === 'APPROVED' ? 'approved' : s === 'REJECTED' ? 'rejected' : 'pending';
  }

  get counts(): Record<Status, number> {
    const b = this.base(this.queue);
    return {
      pending: b.filter(r => this.stateIn(this.queue, r) === 'pending').length,
      approved: b.filter(r => this.stateIn(this.queue, r) === 'approved').length,
      rejected: b.filter(r => this.stateIn(this.queue, r) === 'rejected').length,
      all: b.length
    };
  }

  get list(): OtRequest[] {
    const words = this.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.base(this.queue)
      .filter(r => this.status === 'all' || this.stateIn(this.queue, r) === this.status)
      .filter(r => { const hay = `${r.empName} ${r.empId} ${r.dept} ${r.hodName} ${r.task} ${r.brief}`.toLowerCase(); return words.every(w => hay.includes(w)); });
  }

  // ══ day groups (list view, 2026-12-05) ═══════════════════════════════════════

  /** Cached on the loaded array + the filters: a getter that rebuilt the groups every change detection would
      re-create the cards and replay their entrance animation (flicker). Every decision reloads → new items array. */
  private gCache: { items: OtRequest[]; sig: string; val: DayGroup[] } | null = null;
  get groups(): DayGroup[] {
    const sig = [this.queue, this.status, this.q, this.dept, this.monthKey].join('¦');
    if (this.gCache && this.gCache.items === this.items && this.gCache.sig === sig) { return this.gCache.val; }
    const map = new Map<string, DayGroup>();
    for (const r of this.list) {
      let g = map.get(r.date);
      if (!g) {
        const d = dateOf(r.date);
        g = { date: r.date, wk: d.toLocaleDateString('en-GB', { weekday: 'long' }), day: String(d.getDate()).padStart(2, '0'),
              mon: d.toLocaleDateString('en-GB', { month: 'short' }), special: r.special || '', rows: [], mins: 0, pending: 0 };
        map.set(r.date, g);
      }
      g.rows.push(r);
      g.mins += r.worked;
      if (this.canAct(r)) { g.pending++; }
    }
    const val = [...map.values()];
    this.gCache = { items: this.items, sig, val };
    return val;
  }
  daySelectable(g: DayGroup): OtRequest[] { return g.rows.filter(r => this.canAct(r)); }
  dayAllSelected(g: DayGroup): boolean { const s = this.daySelectable(g); return s.length > 0 && s.every(r => this.selected.has(r.id)); }
  toggleDay(g: DayGroup): void { const all = this.dayAllSelected(g); this.daySelectable(g).forEach(r => all ? this.selected.delete(r.id) : this.selected.add(r.id)); }
  /** where a timeline tick sits (the bar runs 06:00 → 20:00) */
  tickPos(t: string): number { return (+t.slice(0, 2) - 6) / 14 * 100; }

  // ══ selection ══════════════════════════════════════════════════════════════

  canAct(r: OtRequest): boolean { return r.canAct ?? this.stateIn(this.queue, r) === 'pending'; }
  canRevert(r: OtRequest): boolean {
    return r.canRevert ?? (this.queue === 'hod'
      ? r.hod === 'REJECTED' || (r.hod === 'APPROVED' && r.ops === 'PENDING')
      : r.ops === 'APPROVED' || r.ops === 'REJECTED');
  }
  get selectedItems(): OtRequest[] { return this.list.filter(r => this.selected.has(r.id)); }
  get selectable(): OtRequest[] { return this.list.filter(r => this.canAct(r)); }
  get allSelected(): boolean { return this.selectable.length > 0 && this.selectable.every(r => this.selected.has(r.id)); }
  toggleSel(r: OtRequest, ev?: Event): void { ev?.stopPropagation(); this.selected.has(r.id) ? this.selected.delete(r.id) : this.selected.add(r.id); }
  toggleAll(): void { const all = this.allSelected; this.selectable.forEach(r => all ? this.selected.delete(r.id) : this.selected.add(r.id)); }

  // ══ decisions ══════════════════════════════════════════════════════════════

  /** HOD approves / rejects, Operations confirms / rejects — all the chosen requests or none */
  async decide(rs: OtRequest[], approve: boolean, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    if (!rs.length || this.busy) { return; }
    const who = this.queue === 'hod' ? 'HOD' : 'Operations';
    const what = rs.length === 1
      ? `<b>${this.esc(rs[0].empName)}</b> · ${fmtLong(rs[0].date)} · ${hhmm(rs[0].worked)} logged`
      : `<b>${rs.length} requests</b> · ${hhmm(rs.reduce((s, r) => s + r.worked, 0))} logged in total`;
    const res = await Swal.fire({
      title: `${approve ? (this.queue === 'hod' ? 'Approve' : 'Confirm') : 'Reject'} OT`, html: what, input: 'textarea',
      inputPlaceholder: approve ? `${who} note (optional)` : 'Reason (required)', inputAttributes: { maxlength: '300' },
      inputValidator: v => (!approve && !(v || '').trim() ? 'Please give a reason' : null),
      showCancelButton: true, reverseButtons: true, confirmButtonText: approve ? (this.queue === 'hod' ? 'Approve' : 'Confirm') : 'Reject', cancelButtonText: 'Back',
      confirmButtonColor: approve ? '#0f9d6b' : '#d92d20', cancelButtonColor: '#64748b', theme: this.swalTheme()
    });
    if (!res.isConfirmed) { return; }
    const note = String(res.value ?? '').trim();
    const done = await this.send(rs, approve ? 'A' : 'R', note);
    if (done === null) { return; }
    this.toast(rs.length === 1 ? (approve ? 'Approved' : 'Rejected') : `${done} requests ${approve ? 'approved' : 'rejected'}`);
  }

  /** one DecideRequests call, then reload; returns how many were done, or null when the database refused */
  private async send(rs: OtRequest[], action: 'A' | 'R' | 'C', note: string): Promise<number | null> {
    this.busy = true;
    try {
      const out = await firstValueFrom(this.api.DecideOtRequests({
        queue: this.queue === 'hod' ? 'H' : 'O', action, note, requestIds: rs.map(r => r.id)
      }));
      if (!out?.success) { this.toast(out?.message || 'Nothing was changed', 'error'); return null; }
      rs.forEach(r => this.selected.delete(r.id));
      this.detail = null;
      await this.load();
      return out.data?.doneCount ?? rs.length;
    } catch (e) {
      this.toast(this.errText(e, 'Nothing was changed'), 'error');
      return null;
    } finally {
      this.busy = false;
    }
  }

  /** back to pending */
  async revert(r: OtRequest, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    if (this.busy) { return; }
    const res = await Swal.fire({
      title: 'Revert to pending?', html: `${this.esc(r.empName)} · ${fmtLong(r.date)}`, icon: 'warning', showCancelButton: true, reverseButtons: true,
      confirmButtonText: 'Revert', cancelButtonText: 'Back', confirmButtonColor: '#b7791f', cancelButtonColor: '#64748b', theme: this.swalTheme()
    });
    if (!res.isConfirmed) { return; }
    if (await this.send([r], 'C', '') === null) { return; }
    this.toast('Reverted to pending');
  }

  exportCsv(): void {
    csvDownload(`ot-${this.queue === 'hod' ? 'hod' : 'operations'}-${this.monthKey}${this.dept ? '-' + this.deptLabel.replace(/[^A-Za-z0-9]+/g, '-') : ''}.csv`,
      ['Date', 'Employee ID', 'Employee', 'Department', 'Punches', 'Worked', 'DPR', 'Allowance (est.)', 'Task', 'Brief', 'HOD', 'HOD status', 'HOD remark', 'Operations status', 'Operations remark'],
      this.list.map(r => [r.date, r.empId, r.empName, r.dept, r.punches.join(' | '), hhmm(r.worked), hhmm(dprMin(r.tasks)), ALLOW_LABEL[allowance(r.punches)],
        r.task, r.brief, r.hodName, r.hod, r.hodRemark, r.ops === 'WAITING' ? '' : r.ops, r.opsRemark]));
  }

  // ══ view helpers ═══════════════════════════════════════════════════════════

  // trackBy: lists rebuilt on every change detection keep their DOM nodes, so entrance animations
  // play once instead of restarting (the flicker / "disappearing" cards)
  tIdx = (i: number): number => i;
  tIso = (_: number, p: { iso: string }): string => p.iso;
  tDate = (_: number, d: { date: string }): string => d.date;
  tKey = (_: number, d: { key: string }): string => d.key;
  tId = (_: number, r: { id: number }): number => r.id;

  open(r: OtRequest): void { this.detail = r; this.loadHistory(r); }
  close(): void { this.detail = null; }

  // ══ history, copy, month report (old page parity) ══════════════════════════

  /** who did what to the open request (TS_STAFF_OT_LOG via GetRequest) */
  history: OtLogEntry[] = [];
  historyState: 'idle' | 'loading' | 'error' = 'idle';
  private historyFor = 0;
  private async loadHistory(r: OtRequest): Promise<void> {
    this.historyFor = r.id;
    this.history = [];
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
    const text = dprText(r);
    try { await navigator.clipboard.writeText(text); this.toast('DPR copied'); }
    catch { this.toast('Could not copy — select the text instead', 'error'); }
  }

  /** Operations: every live request of the month, whatever its status — the old ".xlsx" month report */
  reporting = false;
  async exportMonthReport(): Promise<void> {
    if (this.reporting) { return; }
    this.reporting = true;
    try {
      const res = await firstValueFrom(this.api.GetOtMonthReport({ year: this.y, month: this.m + 1 }));
      if (!res?.success) { this.toast(res?.message || 'Could not build the report', 'error'); return; }
      const all: any[] = Array.isArray(res.data) ? res.data : [];
      // the department chosen on the screen applies to the report too
      const rows = this.dept ? all.filter(x => this.deptKey((x.department ?? '').toString()) === this.dept) : all;
      if (!rows.length) { this.toast('No OT requests in ' + this.monthLabel + (this.dept ? ' for ' + this.deptLabel : ''), 'error'); return; }
      const st = (v: unknown, ops = false) => {
        const s = (v ?? '').toString().trim().toUpperCase();
        return s === 'A' ? (ops ? 'Confirmed' : 'Approved') : s === 'R' ? 'Rejected' : s === 'W' ? '' : 'Pending';
      };
      const d = (v: unknown) => (v ? (v as string).toString().slice(0, 10) : '');
      const deptPart = this.dept ? '_' + this.deptLabel.replace(/[^A-Za-z0-9]+/g, '-') : '';
      csvDownload(`SOT_${new Date(this.y, this.m, 1).toLocaleDateString('en-GB', { month: 'short' })}-${this.y}${deptPart}.csv`,
        ['Date', 'Day', 'Employee ID', 'Employee Name', 'Department', 'Site', 'First punch', 'Last punch', 'Punches', 'DPR time', 'DPR',
         'Brief', 'HOD', 'HOD Name', 'HOD Status', 'HOD Notes', 'Operations Status', 'Operations Note', 'Operations By', 'Logged Hours', 'Requested On'],
        rows.map(x => [d(x.workDate), x.workDate ? dateOf(d(x.workDate)).toLocaleDateString('en-GB', { weekday: 'long' }) : '',
          x.empId, x.empName, x.department, x.site, x.firstPunch, x.lastPunch, x.punchCount, hhmm(Number(x.dprMin) || 0), x.taskSummary,
          x.brief, x.hodId, x.hodName, st(x.hodStatus), x.hodNote,
          (x.hodStatus || '').toString().trim().toUpperCase() === 'A' ? st(x.opsStatus, true) : '', x.opsNote, x.opsByName,
          hhmm(Number(x.workedMin) || 0), x.requestedOn ? fmtStamp(x.requestedOn) : '']));
      this.toast(`${rows.length} requests exported`);
    } catch (e) {
      this.toast(this.errText(e, 'Could not build the report'), 'error');
    } finally {
      this.reporting = false;
    }
  }
  stageLabel(r: OtRequest): string { return STAGE_LABEL[stage(r)]; }
  stageClass(r: OtRequest): string { return stageCls(stage(r)); }
  allowLabel(p: string[]): string { const a = allowance(p); return a === 'full' ? 'Full day' : a === 'half' ? 'Half day' : 'Not eligible'; }
  allowClass(p: string[]): string { const a = allowance(p); return a === 'full' ? 'full' : a === 'half' ? 'info' : 'bad'; }
  barOf(p: string[]): Bar { return bar(p); }
  checksOf(r: OtRequest) { return checks(r.punches, r.tasks); }
  work(p: string[]): string { return hm(workMin(p)); }
  dpr(r: OtRequest): number { return dprMin(r.tasks); }
  over(r: OtRequest): boolean { return r.worked > workMin(r.punches) + 30; }
  hm(v: number): string { return hm(v); }
  hhmm(v: number): string { return hhmm(v); }
  short(iso: string): string { return fmtShort(iso); }
  long(iso: string): string { return fmtLong(iso); }
  stamp(iso: string): string { return fmtStamp(iso); }
  ini(n: string): string { return initials(n); }
  hueOf(id: string): number { return hue(id); }
  dayName(iso: string): string { return dateOf(iso).toLocaleDateString('en-GB', { weekday: 'long' }); }

  vsteps(r: OtRequest): { label: string; sub: string; cls: string }[] {
    const s = stage(r);
    return [
      { label: 'Submitted', sub: fmtStamp(r.requestedOn), cls: 'done' },
      { label: 'HOD approval', sub: s === 'hod' ? 'Waiting for ' + r.hodName : (s === 'hod-rejected' ? 'Rejected by ' : 'Approved by ') + r.hodName,
        cls: s === 'hod' ? 'cur' : s === 'hod-rejected' ? 'bad' : 'done' },
      { label: 'Operations review', sub: s === 'ops' ? 'Checking punches & DPR' : s === 'ops-rejected' ? 'Rejected' : s === 'done' ? 'Confirmed' : 'After HOD approval',
        cls: s === 'ops' ? 'cur' : s === 'ops-rejected' ? 'bad' : s === 'done' ? 'done' : '' },
      { label: 'Paid with salary', sub: 'With the ' + new Date(dateOf(r.date).getFullYear(), dateOf(r.date).getMonth() + 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + ' salary',
        cls: s === 'done' ? 'cur' : '' }
    ];
  }

  @HostListener('document:keydown.escape')
  onEsc(): void { if (this.deptOpen) { this.deptOpen = false; return; } if (this.detail) { this.detail = null; } }

  // ══ department picker ══════════════════════════════════════════════════════
  deptOpen = false;
  deptQ = '';
  toggleDept(): void { this.deptOpen = !this.deptOpen; this.deptQ = ''; }
  pickDept(k: string): void { this.setDept(k); this.deptOpen = false; }
  get deptShown() {
    const w = this.deptQ.trim().toLowerCase();
    return w ? this.departments.filter(d => d.label.toLowerCase().includes(w)) : this.departments;
  }
  get deptMax(): number { return Math.max(1, ...this.departments.map(d => d.n)); }
  get deptCount(): number { return this.departments.find(d => d.key === this.dept)?.n ?? 0; }
  @HostListener('document:click')
  onDocClick(): void { if (this.deptOpen) { this.deptOpen = false; } }

  // ══ utils ═════════════════════════════════════════════════════════════════

  private readUser(): { id: string; name: string } {
    try {
      const u = JSON.parse(localStorage.getItem('current_user') || '{}');
      return { id: (u.empId || u.employeeId || 'ITS48').toString().trim(), name: titleCase((u.employeeName || u.name || 'You').toString().trim()) };
    } catch { return { id: 'ITS48', name: 'You' }; }
  }
  private esc(v: unknown): string {
    return (v ?? '').toString().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
  }
  private swalTheme(): 'dark' | 'light' { return document.body.classList.contains('dark-theme') ? 'dark' : 'light'; }
  private toast(title: string, icon: 'success' | 'error' = 'success'): void {
    Swal.fire({ toast: true, position: 'top-end', icon, title, showConfirmButton: false, timer: icon === 'error' ? 4500 : 2400, timerProgressBar: true, theme: this.swalTheme() });
  }
  /** the message the API sent with an error status, else a plain fallback */
  private errText(e: any, fallback: string): string {
    return (e?.error?.message || e?.error?.Message || (typeof e?.error === 'string' && e.error.length < 160 ? e.error : '') || fallback).toString();
  }
}
