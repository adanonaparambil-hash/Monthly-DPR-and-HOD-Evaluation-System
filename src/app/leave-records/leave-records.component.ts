import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import Swal from 'sweetalert2';
import { Api } from '../services/api';
import { AvatarUtil } from '../utils/avatar.util';
import { CraneLoaderComponent } from '../shared/crane-loader/crane-loader.component';
import { buildLeavePdf } from '../leave-application/leave-view/leave-pdf';
import { buildLeaveListPdf } from './leave-list-pdf';

type Mode = 'inbox' | 'report';
type Status = 'Pending' | 'Approved' | 'Rejected' | 'Withdrawn';
type OldStatus = Status | 'Cancelled';

/** A request from the old portal (source P) or Axpert (source A) — read-only (PKG_LEAVE_OLD). */
interface OldRow {
  key: string;
  source: string;
  oldId: number;
  employeeId: string;
  employeeName: string;
  department: string;
  isMine: boolean;
  fromDate: string | null;
  toDate: string | null;
  noOfDays: number | null;
  reason: string;
  leaveTypeName: string;
  contactNumber: string;
  handoverName: string;
  handoverId: string;
  handoverStatus: string;   // N none | P | A | R
  handoverNotes: string;
  handoverOn: string;
  hodName: string;
  hodId: string;
  hodStatus: string;        // P | A | R
  hodNotes: string;
  hodOn: string;
  fileCount: number;
  status: OldStatus;
}

/** One leave row, from either the approval inbox or my own applications. */
interface LeaveRow {
  leaveId: number;
  approvalId?: number;
  employeeId: string;
  employeeName: string;
  department: string;
  designation: string;
  leaveTypeName: string;
  fromDate: string | null;
  toDate: string | null;
  noOfDays: number;
  status: Status;
  requestDate: string | null;
  approvalDate?: string | null;
  /** inbox: HANDOVER / HOD step name; whether it is my turn now */
  stageName?: string;
  canAct?: boolean;
  /** report: where the application is in its chain */
  approverName?: string;
  approvedSteps?: number;
  totalSteps?: number;
}

/**
 * Leave applications on their own pages (moved out of Approval Management):
 *
 *  /leave-inbox   Approvals → Leave Approvals            mode 'inbox'
 *                 PKG_LEAVEFORM.SP_GET_LEAVE_APPROVAL_INBOX — steps assigned to me
 *                 (handover first, then HOD); server-side paging.
 *  /leave-report  Past Reports → Leave Application Report mode 'report'
 *                 PKG_LEAVEFORM.SP_GET_MY_LEAVE_APPLICATIONS — everything I applied
 *                 for, with a summary; one call, paged on the client.
 *
 * Both open the existing leave view (/leave-application?leaveId=…) to read or act,
 * and come back here with the filters and page kept. Styling is Approval
 * Management's own stylesheet, so the three pages look the same.
 */
@Component({
  selector: 'app-leave-records',
  standalone: true,
  imports: [CommonModule, FormsModule, CraneLoaderComponent],
  templateUrl: './leave-records.component.html',
  styleUrls: ['../leave-approval/leave-approval.component.css', './leave-records.component.css']
})
export class LeaveRecordsComponent implements OnInit, OnDestroy {
  mode: Mode = 'inbox';

  loading = false;
  error = '';
  showFilters = true;

  /** inbox: the current server page. report: every application I made. */
  private rows: LeaveRow[] = [];

  // filters
  status = 'P';               // inbox: P | A | R | ALL — report: ALL | P | A | R
  fromDate = '';
  toDate = '';
  leaveType = 'all';          // report only, applied on the client
  empSearch = '';             // inbox only
  empId = '';
  showEmpDd = false;
  private empList: { idValue: string; description: string }[] = [];
  filteredEmp: { idValue: string; description: string }[] = [];

  // paging
  readonly PAGE_SIZES = [25, 50, 100];
  pageNo = 1;
  pageSize = 50;
  private serverTotal = 0;

  // report: requests made in this portal ('new') or the old portal / Axpert ('old', read-only)
  source: 'new' | 'old' = 'new';
  /** report: M my own · T my department(s) — HOD · A every employee — HR / Admin / Operations */
  scope: 'M' | 'T' | 'A' = 'M';
  /** report: what this user may pick (LeaveForm/GetLeaveAccess) */
  access = { viewAll: false, hod: false, departments: [] as string[] };
  /** report, scope T / A: one department ('' = all the user may see) */
  department = '';
  private oldRows: OldRow[] = [];

  // old record popup + its documents
  oldDetail: OldRow | null = null;
  docIndex: number | null = null;
  docUrl: SafeResourceUrl | null = null;
  docHref = '';
  docLoading = false;
  docError = '';
  /** documents of the open record whose file is not in the store this server reads */
  docMissing = new Set<number>();
  private docSub?: Subscription;
  private docObjectUrl = '';
  /** applicant details for the popup and the PDF (GetEmployeeProfile, as on the leave view) */
  oldProfile: { photo: string; designation: string; department: string; location: string; doj: string; email: string; phone: string } | null = null;
  private profileSub?: Subscription;
  /** a PDF / print / list report is being built */
  making: 'pdf' | 'print' | 'list' | null = null;
  exportOpen = false;

  private subs: Subscription[] = [];
  private loadSub?: Subscription;

  constructor(private api: Api, private route: ActivatedRoute, private router: Router, private sanitizer: DomSanitizer) {}

  get isOld(): boolean { return this.mode === 'report' && this.source === 'old'; }

  ngOnInit(): void {
    this.mode = this.route.snapshot.data['mode'] === 'report' ? 'report' : 'inbox';
    this.status = this.mode === 'inbox' ? 'P' : 'ALL';
    this.restoreState();

    if (this.mode === 'inbox') {
      this.loadEmployees();
      this.load();
      return;
    }

    // report: what may this user see? (then load)
    this.subs.push(this.api.GetLeaveAccess().subscribe({
      next: (res: any) => {
        const d = res?.data || {};
        this.access = {
          viewAll: (d.isViewAll || '').toString().toUpperCase() === 'Y',
          hod: (d.isHod || '').toString().toUpperCase() === 'Y',
          departments: Array.isArray(d.departments) ? d.departments : []
        };
        if ((this.scope === 'A' && !this.access.viewAll) || (this.scope === 'T' && !this.access.hod)) { this.scope = 'M'; }
        if (this.access.viewAll || this.access.hod) { this.loadEmployees(); }
        this.load();
      },
      error: () => { this.scope = 'M'; this.load(); }
    }));
  }

  /** employee filter list (inbox, and the report for HODs / HR) */
  private loadEmployees(): void {
    if (this.empList.length) { return; }
    this.subs.push(this.api.GetEmployeeListAll().subscribe({
      next: (res: any) => {
        const data = res?.data || res || [];
        this.empList = Array.isArray(data) ? data : [];
        this.filteredEmp = this.empList.slice(0, 200);
      },
      error: () => { /* the filter just stays empty */ }
    }));
  }

  /** report: the scope chips this user gets */
  get scopes(): { key: 'M' | 'T' | 'A'; label: string; title: string }[] {
    const s: { key: 'M' | 'T' | 'A'; label: string; title: string }[] = [{ key: 'M', label: 'Mine', title: 'Your own leave' }];
    if (this.access.hod) { s.push({ key: 'T', label: 'My department', title: 'Employees of your department(s), and requests you approve' }); }
    if (this.access.viewAll) { s.push({ key: 'A', label: 'All employees', title: 'Every employee (HR, Admin, Operations)' }); }
    return s;
  }
  get teamScope(): boolean { return this.mode === 'report' && this.scope !== 'M'; }

  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
    this.loadSub?.unsubscribe();
    this.closeOld();
  }

  // ── data ──────────────────────────────────────────────────────────────────
  load(): void {
    this.loading = true;
    this.error = '';
    this.loadSub?.unsubscribe();

    if (this.isOld) {
      this.loadSub = this.api.GetOldLeaves({
        scope: this.scope, fromDate: this.fromDate || null, toDate: this.toDate || null,
        department: this.teamScope ? (this.department || null) : null, employeeId: this.teamScope ? (this.empId || null) : null
      }).subscribe({
        next: (res: any) => {
          this.oldRows = res?.success && Array.isArray(res.data) ? res.data.map((x: any) => this.fromOld(x)) : [];
          if (!res?.success) { this.error = res?.message || 'Could not load the old leave records.'; }
          this.loading = false;
        },
        error: () => { this.oldRows = []; this.error = 'Could not load the old leave records.'; this.loading = false; }
      });
      return;
    }

    if (this.mode === 'inbox') {
      this.loadSub = this.api.GetLeaveApprovalInbox({
        status: this.status,
        fromDate: this.fromDate || null,
        toDate: this.toDate || null,
        employeeId: this.empId || undefined,
        pageNo: this.pageNo,
        pageSize: this.pageSize
      }).subscribe({
        next: (res: any) => {
          this.rows = res?.success && Array.isArray(res.data) ? res.data.map((x: any) => this.fromInbox(x)) : [];
          this.serverTotal = res?.success ? (res.totalCount || 0) : 0;
          if (!res?.success) { this.error = res?.message || 'Could not load leave approvals.'; }
          this.loading = false;
        },
        error: () => { this.rows = []; this.serverTotal = 0; this.error = 'Could not load leave approvals.'; this.loading = false; }
      });
    } else {
      this.loadSub = this.api.GetLeaveReport({
        scope: this.scope,
        department: this.teamScope ? (this.department || null) : null,
        employeeId: this.teamScope ? (this.empId || null) : null,
        status: this.status === 'ALL' ? null : this.status,
        fromDate: this.fromDate || null,
        toDate: this.toDate || null
      }).subscribe({
        next: (res: any) => {
          this.rows = res?.success && Array.isArray(res.data) ? res.data.map((x: any) => this.fromMine(x)) : [];
          if (!res?.success) { this.error = res?.message || 'Could not load the leave applications.'; }
          this.loading = false;
        },
        error: () => { this.rows = []; this.error = 'Could not load the leave applications.'; this.loading = false; }
      });
    }
  }

  private fromInbox(x: any): LeaveRow {
    return {
      leaveId: Number(x.leaveId), approvalId: Number(x.approvalId),
      employeeId: x.employeeId || '', employeeName: x.employeeName || x.employeeId || '',
      department: x.department || '', designation: x.designation || '',
      leaveTypeName: x.leaveTypeName || x.leaveType || 'Leave',
      fromDate: x.fromDate, toDate: x.toDate, noOfDays: x.noOfDays || 0,
      status: this.statusOf(x.approvalStatus), requestDate: x.requestDate, approvalDate: x.approvalDate,
      stageName: x.stageName || x.approverRole || '', canAct: (x.canAct || '').toString().toUpperCase() === 'Y'
    };
  }

  private fromMine(x: any): LeaveRow {
    return {
      leaveId: Number(x.leaveId),
      employeeId: x.employeeId || '', employeeName: x.employeeName || x.employeeId || '', department: x.department || '', designation: x.designation || '',
      leaveTypeName: x.leaveTypeName || x.leaveType || 'Leave',
      fromDate: x.fromDate, toDate: x.toDate, noOfDays: x.noOfDays || 0,
      status: this.statusOf(x.status), requestDate: x.submittedDate,
      approverName: x.approverName || '', approvedSteps: x.approvedSteps || 0, totalSteps: x.totalSteps || 0
    };
  }

  private statusOf(s: unknown): Status {
    const v = (s ?? '').toString().trim().toUpperCase();
    return v === 'A' ? 'Approved' : v === 'R' ? 'Rejected' : v === 'C' ? 'Withdrawn' : 'Pending';
  }

  private fromOld(x: any): OldRow {
    const s = (v: unknown) => (v ?? '').toString().trim();
    const st = s(x.status).toUpperCase();
    return {
      key: s(x.source) + ':' + x.oldId, source: s(x.source), oldId: Number(x.oldId),
      employeeId: s(x.employeeId), employeeName: s(x.employeeName) || s(x.employeeId), department: s(x.department),
      isMine: s(x.isMine).toUpperCase() === 'Y',
      fromDate: x.fromDate ?? null, toDate: x.toDate ?? null, noOfDays: x.noOfDays ?? null,
      reason: s(x.reason), leaveTypeName: s(x.leaveTypeName) || s(x.leaveCode) || 'Leave', contactNumber: s(x.contactNumber),
      handoverName: s(x.handoverName), handoverId: s(x.handoverId), handoverStatus: s(x.handoverStatus).toUpperCase() || 'N',
      handoverNotes: s(x.handoverNotes), handoverOn: s(x.handoverOn),
      hodName: s(x.hodName), hodId: s(x.hodId), hodStatus: s(x.hodStatus).toUpperCase() || 'P',
      hodNotes: s(x.hodNotes), hodOn: s(x.hodOn),
      fileCount: Number(x.fileCount) || 0,
      status: st === 'A' ? 'Approved' : st === 'R' ? 'Rejected' : st === 'C' ? 'Cancelled' : 'Pending'
    };
  }

  // ── old records (report → Old system) ─────────────────────────────────────
  setSource(s: 'new' | 'old'): void {
    if (this.source === s) { return; }
    this.source = s;
    this.status = 'ALL';
    this.leaveType = 'all';
    this.pageNo = 1;
    this.load();
  }
  setScope(s: 'M' | 'T' | 'A'): void {
    if (this.scope === s) { return; }
    this.scope = s;
    this.leaveType = 'all';
    this.department = '';
    this.empSearch = this.empId = '';
    this.pageNo = 1;
    this.load();
  }

  /** status and leave type are applied here; dates go to the API */
  private get oldFiltered(): OldRow[] {
    const want = this.status === 'P' ? 'Pending' : this.status === 'A' ? 'Approved' : this.status === 'R' ? 'Rejected' : this.status === 'C' ? 'Cancelled' : '';
    return this.oldRows.filter(r => (!want || r.status === want) && (this.leaveType === 'all' || r.leaveTypeName === this.leaveType));
  }
  get oldPageRows(): OldRow[] {
    const from = (this.pageNo - 1) * this.pageSize;
    return this.oldFiltered.slice(from, from + this.pageSize);
  }
  oldRef(r: OldRow): string { return (r.source === 'A' ? 'AXP-' : 'OLD-') + r.oldId; }
  stepLabel(s: string): string { return s === 'A' ? 'Approved' : s === 'R' ? 'Rejected' : s === 'N' ? 'No handover' : 'Pending'; }
  stepCls(s: string): string { return s === 'A' ? 's-approved' : s === 'R' ? 's-rejected' : s === 'N' ? 's-none' : 's-pending'; }
  stepIcon(s: string): string { return s === 'A' ? 'fa-check' : s === 'R' ? 'fa-xmark' : s === 'N' ? 'fa-minus' : 'fa-clock'; }
  statusIcon(s: string): string {
    return s === 'Approved' ? 'fa-circle-check' : s === 'Rejected' ? 'fa-circle-xmark' : s === 'Cancelled' ? 'fa-ban' : 'fa-clock';
  }

  /** Icon from the leave type's name (old types are free text, so match on words). */
  typeIcon(name: string): string {
    const n = (name || '').toLowerCase();
    if (/sick|medical|patient|covid|quarantine/.test(n)) { return 'fa-notes-medical'; }
    if (/annual|vacation/.test(n)) { return 'fa-umbrella-beach'; }
    if (/emergency/.test(n)) { return 'fa-plane-departure'; }
    if (/maternity|paternity/.test(n)) { return 'fa-baby'; }
    if (/marriage/.test(n)) { return 'fa-ring'; }
    if (/death|bereave/.test(n)) { return 'fa-dove'; }
    if (/study|exam|education|cme/.test(n)) { return 'fa-graduation-cap'; }
    if (/pilgrim|hajj|umrah/.test(n)) { return 'fa-kaaba'; }
    if (/unpaid/.test(n)) { return 'fa-wallet'; }
    if (/comp|off/.test(n)) { return 'fa-business-time'; }
    return 'fa-calendar-days';
  }

  /** "Monday" for a date, '' when there is none. */
  dayName(v: string | null): string {
    const d = v ? new Date(v) : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { weekday: 'long' }) : '';
  }
  docNumbers(r: OldRow): number[] { return Array.from({ length: Math.max(0, r.fileCount) }, (_, i) => i); }

  openOld(r: OldRow): void {
    this.closeDoc();
    this.docMissing = new Set<number>();
    this.oldDetail = r;
    this.oldProfile = null;
    this.profileSub?.unsubscribe();
    if (!r.employeeId) { return; }
    this.profileSub = this.api.GetEmployeeProfile(r.employeeId).subscribe({
      next: (res: any) => {
        const p = res?.success ? res.data : null;
        if (!p || this.oldDetail !== r) { return; }
        const s = (v: unknown) => (v ?? '').toString().trim();
        this.oldProfile = {
          photo: s(p.profileImageBase64) ? AvatarUtil.processProfileImage(p.profileImageBase64) : '',
          designation: s(p.designation), department: s(p.department), location: s(p.location),
          doj: s(p.doj), email: s(p.email), phone: s(p.phone || p.telephone)
        };
      },
      error: () => { /* the popup keeps name + ID */ }
    });
  }
  closeOld(): void {
    this.closeDoc();
    this.profileSub?.unsubscribe();
    this.oldDetail = null;
    this.oldProfile = null;
  }
  photoFailed(): void { if (this.oldProfile) { this.oldProfile = { ...this.oldProfile, photo: '' }; } }

  /** "Approved by Vinod Pillai on 01/07/2026 10:31 AM" style line for a step */
  stepWho(name: string, id: string, on: string): string {
    const who = this.tc(name) || id;
    return [who, on].filter(Boolean).join(' · ');
  }

  /** Saves one document without opening it. */
  downloadDoc(i: number, ev?: Event): void {
    ev?.stopPropagation();
    const r = this.oldDetail;
    if (!r) { return; }
    this.subs.push(this.api.GetOldLeaveFile(r.source, r.oldId, i).subscribe({
      next: (blob: Blob) => {
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        const a = document.createElement('a');
        a.href = url; a.download = `${this.oldRef(r)}-document-${i + 1}.pdf`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      },
      error: (e: any) => this.docFailed(i, e)
    }));
  }
  /** 404 = the file is not in the store this server reads: mark the row; anything else is a real error. */
  private docFailed(i: number, e: any): void {
    this.docLoading = false;
    if (e?.status === 404) {
      this.docMissing = new Set(this.docMissing).add(i);
      if (this.docIndex === i) { this.docIndex = null; }
      return;
    }
    this.docIndex = i;
    this.docError = 'The document could not be opened. Please try again.';
  }

  /** The old request as the same one-page leave document the new system prints. */
  async oldPdf(kind: 'pdf' | 'print'): Promise<void> {
    const r = this.oldDetail;
    if (!r || this.making) { return; }
    this.making = kind;
    try {
      const p = this.oldProfile;
      const d = (v: string | null) => this.fmtDate(v) || '—';
      const st: 'A' | 'R' | 'P' | 'C' = r.status === 'Approved' ? 'A' : r.status === 'Rejected' ? 'R' : r.status === 'Cancelled' ? 'C' : 'P';
      const steps = [] as { step: string; approver: string; status: string; date: string; remarks: string }[];
      if (r.handoverStatus !== 'N') {
        steps.push({ step: 'Handover', approver: this.tc(r.handoverName) || r.handoverId, status: this.stepLabel(r.handoverStatus), date: r.handoverOn, remarks: r.handoverNotes });
      }
      steps.push({ step: 'HOD', approver: this.tc(r.hodName) || r.hodId, status: this.stepLabel(r.hodStatus), date: r.hodOn, remarks: r.hodNotes });
      const pdf = await buildLeavePdf({
        leaveNo: this.oldRef(r), status: st, statusLabel: r.status, generatedBy: this.meName(),
        applicant: {
          name: this.tc(r.employeeName), empId: r.employeeId, designation: this.tc(p?.designation) || '—', department: this.tc(p?.department) || '—',
          location: this.tc(p?.location) || '—', joined: p?.doj ? this.fmtDate(p.doj) || p.doj : '—', email: p?.email || '—', phone: p?.phone || '—'
        },
        leave: {
          type: this.tc(r.leaveTypeName), from: d(r.fromDate), to: d(r.toDate), days: r.noOfDays === null ? '—' : String(r.noOfDays),
          submitted: `Old ${r.source === 'A' ? 'Axpert' : 'portal'}`, contact: r.contactNumber || '—', route: '—',
          approver: this.tc(r.hodName) || r.hodId || '—', reason: r.reason || '—',
          document: r.fileCount ? `${r.fileCount} PDF ${r.fileCount === 1 ? 'file' : 'files'} in the old portal` : 'None'
        },
        handovers: [],
        approvals: steps,
        result: r.status === 'Cancelled' ? 'Cancelled in Axpert' : r.status
      });
      if (kind === 'pdf') { pdf.save(`Leave_${this.oldRef(r)}_${r.employeeId}.pdf`); return; }
      this.printBlob(pdf.output('blob'));
    } catch {
      Swal.fire({ icon: 'error', title: kind === 'pdf' ? 'Could not create the PDF' : 'Could not prepare the print', text: 'Please try again.' });
    } finally {
      this.making = null;
    }
  }

  /** Print through a hidden frame (same as the leave view), so only the document prints. */
  private printBlob(blob: Blob): void {
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    frame.src = url;
    frame.onload = () => {
      try { frame.contentWindow?.focus(); frame.contentWindow?.print(); }
      catch { window.open(url, '_blank'); }
      setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60000);
    };
    document.body.appendChild(frame);
  }

  private meName(): string {
    try {
      const u = JSON.parse(localStorage.getItem('current_user') || '{}') || {};
      return this.tc(u.employeeName || u.name || '') || (u.empId || '').toString();
    } catch { return ''; }
  }

  /** Fetches one PDF with the signed-in user's token and shows it in the popup. */
  viewDoc(i: number): void {
    const r = this.oldDetail;
    if (!r) { return; }
    this.closeDoc();
    this.docIndex = i;
    this.docLoading = true;
    this.docSub = this.api.GetOldLeaveFile(r.source, r.oldId, i).subscribe({
      next: (blob: Blob) => {
        this.docObjectUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        this.docHref = this.docObjectUrl;
        this.docUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.docObjectUrl);
        this.docLoading = false;
      },
      error: (e: any) => this.docFailed(i, e)
    });
  }
  closeDoc(): void {
    this.docSub?.unsubscribe();
    if (this.docObjectUrl) { URL.revokeObjectURL(this.docObjectUrl); }
    this.docObjectUrl = this.docHref = this.docError = '';
    this.docUrl = null;
    this.docIndex = null;
    this.docLoading = false;
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.exportOpen) { this.exportOpen = false; } else if (this.oldDetail) { this.closeOld(); }
  }

  @HostListener('document:click', ['$event'])
  onDocClick(ev: MouseEvent): void {
    if (this.exportOpen && !(ev.target as HTMLElement)?.closest?.('.lr-export')) { this.exportOpen = false; }
  }

  // ── what is on screen ─────────────────────────────────────────────────────
  /** report: the leave-type filter is applied here (the API has no such filter). */
  private get filtered(): LeaveRow[] {
    return this.mode === 'report' && this.leaveType !== 'all'
      ? this.rows.filter(r => r.leaveTypeName === this.leaveType) : this.rows;
  }
  get total(): number { return this.isOld ? this.oldFiltered.length : this.mode === 'inbox' ? this.serverTotal : this.filtered.length; }
  get totalPages(): number { return Math.max(1, Math.ceil(this.total / this.pageSize)); }
  get pageRows(): LeaveRow[] {
    if (this.mode === 'inbox') { return this.rows; }
    const from = (this.pageNo - 1) * this.pageSize;
    return this.filtered.slice(from, from + this.pageSize);
  }
  get rangeText(): string {
    if (!this.total) { return '0'; }
    const a = (this.pageNo - 1) * this.pageSize + 1;
    return a + '–' + Math.min(this.pageNo * this.pageSize, this.total);
  }
  pageNumbers(): number[] {
    const n = this.totalPages, cur = this.pageNo, max = 5;
    if (n <= max) { return Array.from({ length: n }, (_, i) => i + 1); }
    let start = Math.max(1, cur - 2), end = Math.min(n, cur + 2);
    if (cur <= 3) { end = max; } else if (cur >= n - 2) { start = n - max + 1; }
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }
  rowNo(i: number): number { return (this.pageNo - 1) * this.pageSize + i + 1; }

  /** report: leave types present in my applications, for the filter. */
  get leaveTypes(): string[] {
    const names = this.isOld ? this.oldRows.map(r => r.leaveTypeName) : this.rows.map(r => r.leaveTypeName);
    return Array.from(new Set(names.filter(Boolean))).sort();
  }

  /** inbox: rows where it is my turn right now. */
  get myTurnCount(): number { return this.mode === 'inbox' ? this.rows.filter(r => r.canAct && r.status === 'Pending').length : 0; }

  // ── actions ───────────────────────────────────────────────────────────────
  search(): void { this.pageNo = 1; this.load(); }
  /** old records: status changes are applied on the client */
  statusChanged(): void { if (this.isOld) { this.pageNo = 1; } }

  clear(): void {
    this.status = this.mode === 'inbox' ? 'P' : 'ALL';
    this.fromDate = this.toDate = '';
    this.leaveType = 'all';
    this.department = '';
    this.empSearch = this.empId = '';
    this.filteredEmp = this.empList.slice(0, 200);
    this.search();
  }

  goTo(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.pageNo) { return; }
    this.pageNo = page;
    if (this.mode === 'inbox') { this.load(); }
  }
  pageSizeChanged(): void {
    this.pageNo = 1;
    if (this.mode === 'inbox') { this.load(); }
  }
  typeChanged(): void { this.pageNo = 1; }

  open(r: LeaveRow): void {
    this.saveState();
    sessionStorage.setItem('returnUrl', this.mode === 'inbox' ? '/leave-inbox' : '/leave-report');
    const queryParams: any = { leaveId: r.leaveId };
    if (this.mode === 'inbox' && r.approvalId) { queryParams.approvalID = r.approvalId; }
    this.router.navigate(['/leave-application'], { queryParams });
  }

  newApplication(): void { this.router.navigate(['/leave-application']); }

  // employee filter (inbox)
  onEmpSearch(): void {
    const q = this.empSearch.trim().toLowerCase();
    if (!q) { this.empId = ''; }
    this.filteredEmp = (q ? this.empList.filter(e =>
      (e.description || '').toLowerCase().includes(q) || (e.idValue || '').toLowerCase().includes(q)) : this.empList).slice(0, 200);
  }
  pickEmp(e: { idValue: string; description: string }): void {
    this.empSearch = e.description;
    this.empId = e.idValue;
    this.showEmpDd = false;
  }
  onEmpBlur(): void { setTimeout(() => { this.showEmpDd = false; }, 200); }

  // ── export: this page / all records (CSV), all records (PDF report) ───────
  /** "All records" means every row the filters match; the inbox is paged on the server, so it exports its page. */
  get canExportAll(): boolean { return this.mode === 'report'; }

  private exportTable(all: boolean): { head: string[]; body: string[][]; statusCol: number } {
    const d = (v: string | null | undefined) => this.fmtDate(v);
    const team = this.teamScope;
    if (this.isOld) {
      const head = ['Reference', ...(team ? ['Employee', 'Employee ID', 'Department'] : []), 'Leave type', 'From', 'To', 'Days',
        'Handover', 'Handover status', 'HOD', 'HOD status', 'Status', 'Reason'];
      const body = (all ? this.oldFiltered : this.oldPageRows).map(r => [
        this.oldRef(r), ...(team ? [this.tc(r.employeeName), r.employeeId, this.tc(r.department)] : []), this.tc(r.leaveTypeName), d(r.fromDate), d(r.toDate),
        r.noOfDays === null ? '' : String(r.noOfDays),
        r.handoverStatus === 'N' ? '—' : (this.tc(r.handoverName) || r.handoverId), this.stepLabel(r.handoverStatus),
        this.tc(r.hodName) || r.hodId, this.stepLabel(r.hodStatus), r.status, r.reason]);
      return { head, body, statusCol: head.indexOf('Status') };
    }
    if (this.mode === 'inbox') {
      const head = ['Employee', 'Employee ID', 'Department', 'Leave type', 'From', 'To', 'Days', 'Stage', 'Submitted', 'Status'];
      const body = this.pageRows.map(r => [this.tc(r.employeeName), r.employeeId, this.tc(r.department), this.tc(r.leaveTypeName), d(r.fromDate), d(r.toDate),
        String(r.noOfDays), this.stageText(r), d(r.requestDate), r.status]);
      return { head, body, statusCol: head.indexOf('Status') };
    }
    const head = ['Reference', ...(team ? ['Employee', 'Employee ID', 'Department'] : []), 'Leave type', 'From', 'To', 'Days', 'Approvals', 'Submitted', 'Status'];
    const body = (all ? this.filtered : this.pageRows).map(r => ['#' + r.leaveId, ...(team ? [this.tc(r.employeeName), r.employeeId, this.tc(r.department)] : []),
      this.tc(r.leaveTypeName), d(r.fromDate), d(r.toDate), String(r.noOfDays), `${r.approvedSteps}/${r.totalSteps}`, d(r.requestDate), r.status]);
    return { head, body, statusCol: head.indexOf('Status') };
  }

  private get scopeName(): string {
    return this.scope === 'A' ? 'all employees' : this.scope === 'T' ? 'my department' : 'mine';
  }

  private get exportName(): string {
    const who = this.scope === 'A' ? 'all' : this.scope === 'T' ? 'my-department' : 'mine';
    return this.isOld ? `old-leave-${who}` : this.mode === 'inbox' ? 'leave-approvals' : `leave-applications-${who}`;
  }

  exportCsv(all = false): void {
    this.exportOpen = false;
    const { head, body } = this.exportTable(all && this.canExportAll);
    const esc = (v: unknown) => '"' + (v ?? '').toString().replace(/"/g, '""') + '"';
    const csv = '﻿' + [head, ...body].map(row => row.map(esc).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${this.exportName}${all && this.canExportAll ? '-all' : ''}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /** Every row the filters match, as a landscape PDF report with a status summary. */
  async exportPdf(): Promise<void> {
    this.exportOpen = false;
    if (this.making) { return; }
    this.making = 'list';
    try {
      const { head, body, statusCol } = this.exportTable(this.canExportAll);
      const counts = new Map<string, number>();
      body.forEach(r => counts.set(r[statusCol], (counts.get(r[statusCol]) || 0) + 1));
      const summary = Array.from(counts.entries()).map(([k, n]) => `${k} ${n}`).join('  ·  ');
      const range = this.fromDate || this.toDate ? `${this.fmtDate(this.fromDate) || '…'} – ${this.fmtDate(this.toDate) || '…'}` : 'all dates';
      const statusName = this.status === 'ALL' ? 'all statuses'
        : ({ P: 'pending', A: 'approved', R: 'rejected', C: 'cancelled' } as Record<string, string>)[this.status] || this.status;
      const subtitle = [
        this.isOld ? `Old portal / Axpert records · ${this.scopeName}` : this.mode === 'inbox' ? 'Leave approvals' : `Leave applications · ${this.scopeName}`,
        ...(this.teamScope && this.department ? [this.tc(this.department)] : []),
        ...(this.teamScope && this.empId ? [this.empSearch || this.empId] : []),
        range, statusName, this.leaveType === 'all' ? 'all leave types' : this.tc(this.leaveType)
      ].join('  ·  ');
      const pdf = await buildLeaveListPdf({
        title: this.isOld ? 'Leave Application Report — Old System' : this.mode === 'inbox' ? 'Leave Approvals' : 'Leave Application Report',
        subtitle, generatedBy: this.meName(), head, body, statusCol, summary
      });
      pdf.save(`${this.exportName}.pdf`);
    } catch {
      Swal.fire({ icon: 'error', title: 'Could not create the report', text: 'Please try again.' });
    } finally {
      this.making = null;
    }
  }

  // ── list state (kept while opening a record and coming back) ───────────────
  private get stateKey(): string { return 'leaveRecordsState:' + this.mode; }
  private saveState(): void {
    const s = { status: this.status, fromDate: this.fromDate, toDate: this.toDate, leaveType: this.leaveType,
      empSearch: this.empSearch, empId: this.empId, pageNo: this.pageNo, pageSize: this.pageSize, showFilters: this.showFilters,
      source: this.source, scope: this.scope, department: this.department };
    try { sessionStorage.setItem(this.stateKey, JSON.stringify(s)); } catch { /* storage blocked */ }
  }
  private restoreState(): void {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(this.stateKey); sessionStorage.removeItem(this.stateKey); } catch { return; }
    if (!raw) { return; }
    try {
      const s = JSON.parse(raw);
      this.status = s.status ?? this.status;
      this.fromDate = s.fromDate ?? '';
      this.toDate = s.toDate ?? '';
      this.leaveType = s.leaveType ?? 'all';
      this.empSearch = s.empSearch ?? '';
      this.empId = s.empId ?? '';
      this.pageSize = this.PAGE_SIZES.includes(Number(s.pageSize)) ? Number(s.pageSize) : this.pageSize;
      this.pageNo = Math.max(1, Number(s.pageNo) || 1);
      this.showFilters = s.showFilters !== false;
      this.source = s.source === 'old' ? 'old' : 'new';
      this.scope = s.scope === 'T' || s.scope === 'A' ? s.scope : 'M';      // checked against the user's access once it loads
      this.department = s.department ?? '';
    } catch { /* ignore a bad entry */ }
  }

  // ── labels ────────────────────────────────────────────────────────────────
  private static readonly MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "07 Oct 2026" — fixed month names (en-GB would print "Sept"). */
  fmtDate(v: string | null | undefined): string {
    const d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) { return ''; }
    return String(d.getDate()).padStart(2, '0') + ' ' + LeaveRecordsComponent.MON[d.getMonth()] + ' ' + d.getFullYear();
  }
  fmtTime(v: string | null | undefined): string {
    const d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) { return ''; }
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    return (h % 12 || 12) + ':' + m + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  stageText(r: LeaveRow): string {
    const s = (r.stageName || '').toUpperCase();
    return s.includes('HANDOVER') ? 'Handover' : s.includes('HOD') ? 'HOD' : this.tc(r.stageName);
  }
  progressPct(r: LeaveRow): number {
    return r.totalSteps ? Math.round(((r.approvedSteps || 0) / r.totalSteps) * 100) : 0;
  }
  tc(v: unknown): string {
    const s = (v ?? '').toString().trim();
    if (!s) { return ''; }
    return s.toLowerCase().replace(/(^|[\s&(/-])(\p{L})/gu, (_m: string, p: string, c: string) => p + c.toUpperCase())
      .replace(/\b(It|Hr|Hod|Ced|Qa|Qc|Qs|Qaqc|Mep|Pmc|Pmv|Mis|Dpr|Cad|Ai)\b/g, (w: string) => w.toUpperCase());
  }
  initialsOf(name: unknown): string {
    const w = (name ?? '').toString().trim().split(/\s+/).filter(Boolean);
    return ((w[0]?.[0] || '?') + (w.length > 1 ? w[1][0] : '')).toUpperCase();
  }
  avatarColor(name: unknown): string {
    const palette = ['#0f6b50', '#1d4ed8', '#7c3aed', '#b45309', '#be123c', '#0e7490'];
    const n = (name ?? '').toString();
    let h = 0; for (let i = 0; i < n.length; i++) { h = (h * 31 + n.charCodeAt(i)) >>> 0; }
    return palette[h % palette.length];
  }
  trackRow = (_: number, r: LeaveRow) => r.leaveId + ':' + (r.approvalId ?? '');
}
