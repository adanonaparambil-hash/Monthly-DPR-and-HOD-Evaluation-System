import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import Swal from 'sweetalert2';
import { Api } from '../services/api';
import { CraneLoaderComponent } from '../shared/crane-loader/crane-loader.component';

interface HodRow {
  hodId: string; employeeName: string | null; designation: string | null; status: string | null; departments: string | null;
  isHod: string; allDepts: string; backOffice: string; paused: string; linkCount: number;
}
interface LinkRow {
  hodId: string; linkedId: string; linkedName: string | null; designation: string | null; department: string | null;
  status: string | null; isActive: string; createdOn: string | null; createdBy: string | null;
}
interface AuditRow {
  auditId: number; action: string; hodId: string | null; hodName: string | null; linkedId: string | null; linkedName: string | null;
  details: string | null; actor: string; actorName: string | null; actionOn: string;
}
interface Emp { idValue: string; description: string; }
type Tab = 'hods' | 'activity';
type Filter = 'all' | 'extra' | 'links' | 'none';

/**
 * IT Admin → HOD Dashboard Access.
 *
 * Controls the extras of the HOD dashboard: which HODs may also look at other departments / Back Office (view only),
 * and which person's DPR + daily-log approvals a HOD also receives. A HOD with nothing set runs the normal dashboard.
 * The server authorises every call from the token (holders of the "HOD Dashboard Access" menu may read, CAN_EDIT may
 * change) — this page only mirrors that: canEdit hides the editing controls, it does not enforce anything.
 */
@Component({
  selector: 'app-hod-dash-access',
  standalone: true,
  imports: [CommonModule, FormsModule, CraneLoaderComponent],
  templateUrl: './hod-dash-access.component.html',
  styleUrls: ['./hod-dash-access.component.css']
})
export class HodDashAccessComponent implements OnInit, OnDestroy {
  state: 'loading' | 'ready' | 'denied' | 'error' = 'loading';
  canEdit = false;
  tab: Tab = 'hods';

  hods: HodRow[] = [];
  links: LinkRow[] = [];
  loading = false;
  query = '';
  filter: Filter = 'all';
  /** HOD ids with a call in flight (their switches / chips are disabled meanwhile). */
  busy = new Set<string>();

  // ── link picker (one open at a time) ──
  pickFor: string | null = null;
  pickQuery = '';
  employees: Emp[] = [];

  // ── activity ──
  audit: AuditRow[] = [];
  auditLoading = false;
  auditQuery = '';

  private subs: Subscription[] = [];

  constructor(private api: Api, private toastr: ToastrService) {}

  ngOnInit(): void {
    this.subs.push(this.api.hodDashAdminRights().subscribe({
      next: (res: any) => {
        const r = res?.data || {};
        if (!res?.success || r.canView !== 'Y') { this.state = 'denied'; return; }
        this.canEdit = r.canEdit === 'Y';
        this.state = 'ready';
        this.load();
        this.loadEmployees();
      },
      error: () => { this.state = 'error'; }
    }));
  }

  ngOnDestroy(): void { this.subs.forEach(s => s.unsubscribe()); }

  @HostListener('document:keydown.escape')
  onEscape(): void { this.closePicker(); }

  @HostListener('document:click', ['$event'])
  onDocClick(ev: Event): void {
    if (this.pickFor && !(ev.target as HTMLElement | null)?.closest('.hx-pick, .hx-addlink')) { this.closePicker(); }
  }

  // ═════════════ LOAD ═════════════
  load(): void {
    this.loading = true;
    this.subs.push(this.api.hodDashAdminOverview().subscribe({
      next: (res: any) => {
        this.loading = false;
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load the HOD list.'); return; }
        this.hods = Array.isArray(res.data?.hods) ? res.data.hods : [];
        this.links = Array.isArray(res.data?.links) ? res.data.links : [];
      },
      error: () => { this.loading = false; this.toastr.error('Could not load the HOD list.'); }
    }));
  }

  private loadEmployees(): void {
    this.subs.push(this.api.GetEmployeeListAll().subscribe({
      next: (res: any) => {
        const d = res?.data || res || [];
        this.employees = (Array.isArray(d) ? d : [])
          .map((e: any) => ({ idValue: (e.idValue || '').toString().trim().toUpperCase(), description: (e.description || '').toString().trim() }))
          .filter((e: Emp) => e.idValue);
      },
      error: () => { /* the picker stays empty */ }
    }));
  }

  setTab(t: Tab): void {
    this.closePicker();
    this.tab = t;
    if (t === 'activity') { this.loadAudit(); }
  }

  loadAudit(): void {
    this.auditLoading = true;
    this.subs.push(this.api.hodDashAdminAuditLog(300).subscribe({
      next: (res: any) => {
        this.auditLoading = false;
        this.audit = res?.success && Array.isArray(res.data) ? res.data : [];
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load the activity.'); }
      },
      error: () => { this.auditLoading = false; this.toastr.error('Could not load the activity.'); }
    }));
  }

  // ═════════════ LIST ═════════════
  linksOf(hodId: string): LinkRow[] { return this.links.filter(l => l.hodId === hodId); }
  hasExtra(h: HodRow): boolean { return h.allDepts === 'Y' || h.backOffice === 'Y'; }

  get counts(): Record<Filter, number> {
    return {
      all: this.hods.length,
      extra: this.hods.filter(h => this.hasExtra(h)).length,
      links: this.hods.filter(h => h.linkCount > 0).length,
      none: this.hods.filter(h => !this.hasExtra(h) && h.linkCount === 0).length
    };
  }

  get shown(): HodRow[] {
    const q = this.query.trim().toLowerCase();
    const words = q ? q.split(/\s+/) : [];
    const rank = (h: HodRow) => (this.hasExtra(h) || h.linkCount > 0 ? 0 : 1);   // people with extra access first
    return this.hods.filter(h => {
      if (this.filter === 'extra' && !this.hasExtra(h)) { return false; }
      if (this.filter === 'links' && h.linkCount === 0) { return false; }
      if (this.filter === 'none' && (this.hasExtra(h) || h.linkCount > 0)) { return false; }
      if (!words.length) { return true; }
      const hay = [h.hodId, h.employeeName, h.departments, h.designation, ...this.linksOf(h.hodId).map(l => l.linkedName + ' ' + l.linkedId)]
        .join(' ').toLowerCase();
      return words.every(w => hay.includes(w));
    }).sort((a, b) => rank(a) - rank(b) || (a.employeeName || a.hodId).localeCompare(b.employeeName || b.hodId));
  }

  /** A stable accent colour per person (avatar + stripe). */
  tone(id: string): string {
    const tones = ['var(--brand)', 'var(--blue)', 'var(--violet)', 'var(--amber)', '#0d9488', '#db2777'];
    let n = 0;
    for (let i = 0; i < id.length; i++) { n = (n + id.charCodeAt(i) * (i + 1)) % 997; }
    return tones[n % tones.length];
  }

  initials(name: string | null | undefined): string {
    const p = (name || '').trim().split(/\s+/).filter(Boolean);
    return ((p[0]?.[0] || '?') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  deptChips(h: HodRow): string[] { return (h.departments || '').split(' | ').map(d => d.trim()).filter(Boolean); }
  isGone(status: string | null | undefined): boolean { return !!status && status !== 'ACTIVE' && status !== 'LEAVE'; }

  // ═════════════ CHANGES ═════════════
  toggle(h: HodRow, field: 'allDepts' | 'backOffice'): void {
    if (!this.canEdit || this.busy.has(h.hodId)) { return; }
    const next = { allDepts: h.allDepts, backOffice: h.backOffice, [field]: h[field] === 'Y' ? 'N' : 'Y' };
    this.busy.add(h.hodId);
    this.subs.push(this.api.hodDashAdminSaveAccess({ hodId: h.hodId, allDepts: next.allDepts, backOffice: next.backOffice }).subscribe({
      next: (res: any) => {
        this.busy.delete(h.hodId);
        if (res?.success) {
          h.allDepts = next.allDepts; h.backOffice = next.backOffice; h.paused = 'N';
          this.toastr.success(res.message || 'Access saved');
        } else {
          this.toastr.error(res?.message || 'Could not save.');
        }
      },
      error: () => { this.busy.delete(h.hodId); this.toastr.error('Could not save.'); }
    }));
  }

  openPicker(h: HodRow): void {
    if (!this.canEdit) { return; }
    this.pickFor = this.pickFor === h.hodId ? null : h.hodId;
    this.pickQuery = '';
  }
  closePicker(): void { this.pickFor = null; this.pickQuery = ''; }

  pickMatches(h: HodRow): Emp[] {
    const s = this.pickQuery.trim().toLowerCase();
    if (!s) { return []; }
    const taken = new Set(this.linksOf(h.hodId).map(l => l.linkedId.toUpperCase()));
    taken.add(h.hodId.toUpperCase());
    const words = s.split(/\s+/);
    return this.employees
      .filter(e => !taken.has(e.idValue) && words.every(w => (e.description + ' ' + e.idValue).toLowerCase().includes(w)))
      .slice(0, 25);
  }

  addLink(h: HodRow, e: Emp): void {
    if (!this.canEdit || this.busy.has(h.hodId)) { return; }
    this.busy.add(h.hodId);
    this.subs.push(this.api.hodDashAdminAddLink({ hodId: h.hodId, linkedId: e.idValue }).subscribe({
      next: (res: any) => {
        this.busy.delete(h.hodId);
        if (res?.success) { this.toastr.success('Linked ' + e.description); this.closePicker(); this.load(); }
        else { this.toastr.error(res?.message || 'Could not link.'); }
      },
      error: () => { this.busy.delete(h.hodId); this.toastr.error('Could not link.'); }
    }));
  }

  async removeLink(h: HodRow, l: LinkRow): Promise<void> {
    if (!this.canEdit || this.busy.has(h.hodId)) { return; }
    const res = await Swal.fire({
      title: 'Remove this link?',
      html: `<b>${this.esc(l.linkedName || l.linkedId)}</b> will no longer appear on the dashboard of <b>${this.esc(h.employeeName || h.hodId)}</b>, `
        + 'and their daily-log approvals will no longer come to this HOD.',
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Remove link', cancelButtonText: 'Cancel',
      reverseButtons: true, focusCancel: true, confirmButtonColor: '#dc2626', cancelButtonColor: '#64748b',
      theme: document.body.classList.contains('dark-theme') ? 'dark' : 'light'
    });
    if (!res.isConfirmed) { return; }
    this.busy.add(h.hodId);
    this.subs.push(this.api.hodDashAdminRemoveLink({ hodId: h.hodId, linkedId: l.linkedId }).subscribe({
      next: (r: any) => {
        this.busy.delete(h.hodId);
        if (r?.success) { this.toastr.success(r.message || 'Link removed'); this.load(); }
        else { this.toastr.error(r?.message || 'Could not remove the link.'); }
      },
      error: () => { this.busy.delete(h.hodId); this.toastr.error('Could not remove the link.'); }
    }));
  }

  private esc(v: unknown): string {
    return (v ?? '').toString().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
  }

  // ═════════════ ACTIVITY ═════════════
  get auditShown(): AuditRow[] {
    const q = this.auditQuery.trim().toLowerCase();
    if (!q) { return this.audit; }
    return this.audit.filter(a => [a.action, a.hodId, a.hodName, a.linkedId, a.linkedName, a.details, a.actor, a.actorName].join(' ').toLowerCase().includes(q));
  }
  actionLabel(a: string): string {
    return a === 'ACCESS_SET' ? 'Access changed' : a === 'ACCESS_OFF' ? 'Access removed' : a === 'LINK_ADD' ? 'Person linked' : a === 'LINK_REMOVE' ? 'Link removed' : a;
  }
  actionIcon(a: string): string {
    return a === 'ACCESS_SET' ? 'fa-sliders' : a === 'ACCESS_OFF' ? 'fa-ban' : a === 'LINK_ADD' ? 'fa-link' : a === 'LINK_REMOVE' ? 'fa-link-slash' : 'fa-circle';
  }
  actionTone(a: string): string {
    return a === 'ACCESS_SET' ? 'var(--blue)' : a === 'ACCESS_OFF' ? 'var(--red)' : a === 'LINK_ADD' ? 'var(--brand)' : 'var(--amber)';
  }
  trackHod = (_: number, h: HodRow): string => h.hodId;
}
