import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription, catchError, debounceTime, distinctUntilChanged, of, switchMap } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import Swal from 'sweetalert2';
import { Api } from '../services/api';
import { CraneLoaderComponent } from '../shared/crane-loader/crane-loader.component';

export interface HxReason { reasonCode: string; reasonName: string | null; hoursPerDay: number; }
export interface HxEmployee {
  empId: string; employeeName: string | null; department: string | null; designation: string | null;
  location: string | null; category: string | null; normalHours: number;
}
export type HxState = 'ACTIVE' | 'UPCOMING' | 'ENDED' | 'CANCELLED';
export interface HxRow {
  excId: number; empId: string; employeeName: string | null; department: string | null; designation: string | null;
  location: string | null; normalHours: number | null; reasonCode: string | null; reasonName: string | null; hoursPerDay: number;
  dateFrom: string; dateTo: string; calendarDays: number; remarks: string | null; status: string; state: HxState;
  createdBy: string | null; createdByName: string | null; createdOn: string | null; updatedBy: string | null; updatedOn: string | null;
  cancelledBy: string | null; cancelledOn: string | null; cancelNote: string | null;
}
type Filter = 'all' | 'ACTIVE' | 'UPCOMING' | 'ENDED' | 'CANCELLED';

/** The add / edit panel. */
interface Form {
  excId: number | null;
  emp: HxEmployee | null;
  reasonCode: string;
  dateFrom: string;
  dateTo: string;
  remarks: string;
  saving: boolean;
  error: string;
}

/** Look per reason (icon + tone); unknown codes fall back to "other". */
const REASON_LOOK: Record<string, { icon: string; tone: string }> = {
  MATERNITY: { icon: 'fa-baby', tone: 'pink' },
  MEDICAL: { icon: 'fa-notes-medical', tone: 'blue' },
  OTHER: { icon: 'fa-clipboard-check', tone: 'violet' },
  EXEMPT: { icon: 'fa-shield-heart', tone: 'amber' }
};

/**
 * System Master → DPR Hours Exceptions (2026-12-08).
 *
 * A lower daily DPR target for one employee between two dates — maternity return 7 h, any other reason 6 h, fully
 * exempt 0 h (the reason decides the hours). Everyone else keeps the normal target (Omani 8 h, India 8 h, expat 9 h).
 * The dashboards and the AI report pick the hours up through PKG_DPR_CALC. The database authorises every call
 * (TM_DPR_HRS_EXC_ADMIN); this page only mirrors it.
 */
@Component({
  selector: 'app-dpr-hours-exception',
  standalone: true,
  imports: [CommonModule, FormsModule, CraneLoaderComponent],
  templateUrl: './dpr-hours-exception.component.html',
  styleUrls: ['./dpr-hours-exception.component.css']
})
export class DprHoursExceptionComponent implements OnInit, OnDestroy {
  state: 'loading' | 'ready' | 'denied' | 'error' = 'loading';
  stateMessage = '';

  reasons: HxReason[] = [];
  rows: HxRow[] = [];
  listLoading = false;

  query = '';
  filter: Filter = 'all';
  openId: number | null = null;            // expanded row

  form: Form | null = null;
  empQuery = '';
  empResults: HxEmployee[] = [];
  empLoading = false;
  empOpen = false;
  private empSearch$ = new Subject<string>();
  private subs = new Subscription();

  readonly filterTabs: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'ACTIVE', label: 'Active now' }, { key: 'UPCOMING', label: 'Upcoming' },
    { key: 'ENDED', label: 'Ended' }, { key: 'CANCELLED', label: 'Cancelled' }
  ];

  constructor(private api: Api, private toastr: ToastrService) {}

  ngOnInit(): void {
    this.subs.add(this.empSearch$.pipe(
      debounceTime(250),
      distinctUntilChanged(),
      switchMap(q => {
        this.empLoading = true;
        return this.api.dprHrsExcEmployees(q).pipe(catchError(() => of({ success: false, data: [] })));
      })
    ).subscribe((res: any) => {
      this.empLoading = false;
      this.empResults = (res?.data ?? []) as HxEmployee[];
    }));

    this.subs.add(this.api.dprHrsExcRights().subscribe({
      next: (res: any) => {
        if (!res?.success) { this.state = 'error'; this.stateMessage = res?.message || ''; return; }
        if (res?.data?.canManage !== 'Y') { this.state = 'denied'; return; }
        this.state = 'ready';
        this.loadReasons();
        this.loadList();
      },
      error: () => { this.state = 'error'; }
    }));
  }

  ngOnDestroy(): void { this.subs.unsubscribe(); }

  // ── data ────────────────────────────────────────────────────────────────
  private loadReasons(): void {
    this.api.dprHrsExcReasons().subscribe({
      next: (res: any) => { this.reasons = (res?.data ?? []) as HxReason[]; },
      error: () => this.toastr.error('Could not load the reasons.')
    });
  }

  loadList(): void {
    this.listLoading = true;
    this.api.dprHrsExcList().subscribe({
      next: (res: any) => {
        this.listLoading = false;
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load the exceptions.'); return; }
        this.rows = (res?.data ?? []) as HxRow[];
      },
      error: () => { this.listLoading = false; this.toastr.error('Could not load the exceptions.'); }
    });
  }

  // ── list ────────────────────────────────────────────────────────────────
  get counts(): Record<Filter, number> {
    const c: Record<Filter, number> = { all: this.rows.length, ACTIVE: 0, UPCOMING: 0, ENDED: 0, CANCELLED: 0 };
    for (const r of this.rows) { c[r.state] = (c[r.state] || 0) + 1; }
    return c;
  }

  get visible(): HxRow[] {
    const q = this.query.trim().toLowerCase();
    return this.rows.filter(r =>
      (this.filter === 'all' || r.state === this.filter) &&
      (!q || [r.empId, r.employeeName, r.department, r.reasonName, r.remarks].some(v => (v || '').toLowerCase().includes(q))));
  }

  trackRow = (_: number, r: HxRow) => r.excId;

  toggle(r: HxRow): void { this.openId = this.openId === r.excId ? null : r.excId; }

  look(code: string | null | undefined) { return REASON_LOOK[(code || '').toUpperCase()] ?? REASON_LOOK['OTHER']; }

  initials(name: string | null | undefined): string {
    const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  /** "1 h less", "0 h — fully exempt" … */
  diffLabel(r: { hoursPerDay: number; normalHours: number | null }): string {
    if (r.hoursPerDay === 0) { return 'no DPR hours expected'; }
    if (r.normalHours == null) { return ''; }
    const d = +(r.normalHours - r.hoursPerDay).toFixed(2);
    return d > 0 ? `${d} h less than usual` : d < 0 ? `${-d} h more than usual` : 'same as usual';
  }

  /** How far an active exception has run, 0–100. */
  progress(r: HxRow): number {
    const from = this.toDate(r.dateFrom), to = this.toDate(r.dateTo), today = this.today();
    if (!from || !to) { return 0; }
    const total = (to.getTime() - from.getTime()) / 864e5 + 1;
    const done = Math.min(Math.max((today.getTime() - from.getTime()) / 864e5 + 1, 0), total);
    return Math.round((done / total) * 100);
  }

  daysLeft(r: HxRow): number {
    const to = this.toDate(r.dateTo);
    return to ? Math.max(Math.round((to.getTime() - this.today().getTime()) / 864e5), 0) : 0;
  }

  daysUntil(r: HxRow): number {
    const from = this.toDate(r.dateFrom);
    return from ? Math.max(Math.round((from.getTime() - this.today().getTime()) / 864e5), 0) : 0;
  }

  // ── add / edit panel ────────────────────────────────────────────────────
  openNew(): void {
    this.form = { excId: null, emp: null, reasonCode: this.reasons[0]?.reasonCode ?? 'MATERNITY', dateFrom: this.iso(this.today()), dateTo: '', remarks: '', saving: false, error: '' };
    this.empQuery = '';
    this.empResults = [];
    this.empOpen = false;
  }

  openEdit(r: HxRow, ev?: Event): void {
    ev?.stopPropagation();
    this.form = {
      excId: r.excId,
      emp: { empId: r.empId, employeeName: r.employeeName, department: r.department, designation: r.designation, location: r.location, category: null, normalHours: r.normalHours ?? 0 },
      reasonCode: r.reasonCode || 'OTHER', dateFrom: r.dateFrom, dateTo: r.dateTo, remarks: r.remarks || '', saving: false, error: ''
    };
    this.empQuery = '';
    this.empOpen = false;
  }

  closeForm(): void { if (!this.form?.saving) { this.form = null; } }

  onEmpInput(): void {
    this.empOpen = true;
    this.empSearch$.next(this.empQuery.trim());
  }

  onEmpFocus(): void {
    this.empOpen = true;
    if (!this.empResults.length) { this.empSearch$.next(this.empQuery.trim()); }
  }

  pickEmp(e: HxEmployee): void {
    if (!this.form) { return; }
    this.form.emp = e;
    this.form.error = '';
    this.empOpen = false;
    this.empQuery = '';
  }

  clearEmp(): void {
    if (!this.form || this.form.excId) { return; }
    this.form.emp = null;
    setTimeout(() => (document.getElementById('hx-emp-input') as HTMLInputElement | null)?.focus());
  }

  get chosenReason(): HxReason | undefined { return this.reasons.find(x => x.reasonCode === this.form?.reasonCode); }

  get formDays(): number {
    const f = this.toDate(this.form?.dateFrom), t = this.toDate(this.form?.dateTo);
    return f && t && t >= f ? Math.round((t.getTime() - f.getTime()) / 864e5) + 1 : 0;
  }

  /** Clashes with another ACTIVE exception of the same employee (the server checks again). */
  get formClash(): HxRow | undefined {
    const f = this.form;
    if (!f?.emp || !f.dateFrom || !f.dateTo) { return undefined; }
    return this.rows.find(r => r.status === 'A' && r.empId === f.emp!.empId && r.excId !== f.excId && r.dateFrom <= f.dateTo && r.dateTo >= f.dateFrom);
  }

  get formProblem(): string {
    const f = this.form;
    if (!f) { return ''; }
    if (!f.emp) { return 'Choose the employee.'; }
    if (!f.reasonCode) { return 'Choose a reason.'; }
    if (!f.dateFrom || !f.dateTo) { return 'Choose the From and To dates.'; }
    if (f.dateTo < f.dateFrom) { return 'The To date cannot be before the From date.'; }
    const c = this.formClash;
    if (c) { return `${f.emp.employeeName || f.emp.empId} already has an exception from ${this.fmt(c.dateFrom)} to ${this.fmt(c.dateTo)}. Change or cancel that one first.`; }
    return '';
  }

  save(): void {
    const f = this.form;
    if (!f || f.saving) { return; }
    const problem = this.formProblem;
    if (problem) { f.error = problem; return; }
    f.saving = true;
    f.error = '';
    this.api.dprHrsExcSave({
      excId: f.excId, empId: f.emp!.empId, dateFrom: f.dateFrom, dateTo: f.dateTo,
      reasonCode: f.reasonCode, remarks: f.remarks.trim() || null
    }).subscribe({
      next: (res: any) => {
        f.saving = false;
        if (!res?.success) { f.error = res?.message || 'Could not save.'; return; }
        this.toastr.success(res?.message || 'Saved.');
        this.form = null;
        this.openId = res?.data ?? null;
        this.loadList();
      },
      error: () => { f.saving = false; f.error = 'Could not save. Please try again.'; }
    });
  }

  async cancel(r: HxRow, ev?: Event): Promise<void> {
    ev?.stopPropagation();
    const res = await Swal.fire({
      title: 'Cancel this exception?',
      html: `<b>${this.esc(r.employeeName || r.empId)}</b> goes back to the normal <b>${r.normalHours ?? ''} h</b> a day for
             ${this.esc(this.fmt(r.dateFrom))} – ${this.esc(this.fmt(r.dateTo))}.<br>The record is kept in the history.`,
      icon: 'warning',
      input: 'text',
      inputPlaceholder: 'Reason for cancelling (optional)',
      showCancelButton: true,
      confirmButtonText: 'Yes, cancel it',
      cancelButtonText: 'Keep it',
      confirmButtonColor: '#be123c',
      reverseButtons: true
    });
    if (!res.isConfirmed) { return; }
    this.api.dprHrsExcCancel({ excId: r.excId, note: (res.value || '').toString().trim() || null }).subscribe({
      next: (out: any) => {
        if (!out?.success) { this.toastr.error(out?.message || 'Could not cancel.'); return; }
        this.toastr.success(out?.message || 'Cancelled.');
        this.loadList();
      },
      error: () => this.toastr.error('Could not cancel. Please try again.')
    });
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.empOpen) { this.empOpen = false; return; }
    this.closeForm();
  }

  // ── helpers ─────────────────────────────────────────────────────────────
  private today(): Date { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

  private toDate(s: string | null | undefined): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }

  private iso(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  fmt(s: string | null | undefined): string {
    const d = this.toDate(s);
    return d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  }

  private esc(s: string): string {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }
}
