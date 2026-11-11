import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription, catchError, debounceTime, distinctUntilChanged, of, switchMap } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import Swal, { SweetAlertIcon } from 'sweetalert2';
import { Api } from '../services/api';
import { CraneLoaderComponent } from '../shared/crane-loader/crane-loader.component';

/** One person on the People tab (holds the dashboard menu and/or has project rows). */
export interface QaUser {
  userId: string; employeeName: string | null; department: string | null; designation: string | null; status: string | null;
  hasMenu: string; isAll: string; projectCount: number; since: string | null;
}
export interface QaProject {
  projectCode: string; projectName: string | null; projectLabel: string | null; userCount: number; allCount: number; isConfigured: string;
}
interface ProjectUser {
  userId: string; employeeName: string | null; department: string | null; designation: string | null; status: string | null;
  hasMenu: string; viaAll: string; grantedOn: string | null; grantedBy: string | null;
}
interface ProjectRef { projectCode: string; projectName: string | null; projectLabel: string | null; }
interface AuditRow {
  auditId: number; action: string; userId: string | null; userName: string | null; projectCode: string | null;
  details: string | null; actor: string; actorName: string | null; actionOn: string;
}
interface Emp { idValue: string; description: string; }
/** The "Manage access" side panel. */
interface Panel {
  userId: string; name: string; department: string | null; designation: string | null; status: string | null; hasMenu: boolean;
  isNew: boolean; loading: boolean; saving: boolean;
  isAll: boolean; projects: ProjectRef[]; origAll: boolean; origKey: string;
}
type Tab = 'people' | 'projects' | 'activity';
type Filter = 'all' | 'every' | 'limited' | 'nothing' | 'nomenu' | 'attention';

/**
 * IT Admin → QA/QC Project Access.
 *
 * Chooses which projects each person sees on the QA/QC dashboard: assigned projects only, or ALL projects for people
 * flagged "All projects". Someone who holds the dashboard menu but has neither sees nothing. The server authorises every
 * call from the token (holders of the "QA/QC Project Access" menu may read, CAN_EDIT may change) — this page only mirrors
 * that: canEdit hides the editing controls, it does not enforce anything.
 */
@Component({
  selector: 'app-qaqc-access',
  standalone: true,
  imports: [CommonModule, FormsModule, CraneLoaderComponent],
  templateUrl: './qaqc-access.component.html',
  styleUrls: ['./qaqc-access.component.css']
})
export class QaqcAccessComponent implements OnInit, OnDestroy {
  state: 'loading' | 'ready' | 'denied' | 'error' = 'loading';
  canEdit = false;
  tab: Tab = 'people';

  // ── shared lookups ──
  employees: Emp[] = [];
  projects: QaProject[] = [];          // configured projects (at least one person)

  // ── people ──
  users: QaUser[] = [];
  usersLoading = false;
  peopleQuery = '';
  filter: Filter = 'all';
  sortKey: 'name' | 'projects' | 'recent' = 'name';
  readonly sortOptions: { key: 'name' | 'projects' | 'recent'; label: string }[] = [
    { key: 'name', label: 'Name A–Z' }, { key: 'projects', label: 'Most projects first' }, { key: 'recent', label: 'Newest first' }
  ];
  readonly filterTabs: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' }, { key: 'every', label: 'All projects' }, { key: 'limited', label: 'Limited' },
    { key: 'nothing', label: 'Nothing' }, { key: 'nomenu', label: 'No menu' }
  ];

  // ── manage panel ──
  panel: Panel | null = null;
  empQuery = '';
  empDdOpen = false;
  pQuery = '';
  pDdOpen = false;
  pBusy = false;
  pResults: QaProject[] = [];

  // ── projects tab ──
  projLoading = false;
  sel: QaProject | null = null;
  projUsers: ProjectUser[] = [];
  projUsersLoading = false;
  projUserQuery = '';
  newProjQuery = '';
  newProjDdOpen = false;
  newProjBusy = false;
  newProjResults: QaProject[] = [];
  addQuery = '';
  addDdOpen = false;
  addList: Emp[] = [];
  adding = false;
  busyUser = '';

  // ── activity ──
  audit: AuditRow[] = [];
  auditLoading = false;
  auditQuery = '';
  auditAction = 'ALL';

  private subs: Subscription[] = [];
  private panelSearch$ = new Subject<string>();
  private newProjSearch$ = new Subject<string>();

  constructor(private api: Api, private toastr: ToastrService) {}

  ngOnInit(): void {
    this.subs.push(this.api.qaqcAccessRights().subscribe({
      next: (res: any) => {
        const r = res?.data || {};
        if (!res?.success || r.canView !== 'Y') { this.state = 'denied'; return; }
        this.canEdit = r.canEdit === 'Y';
        this.state = 'ready';
        this.setupSearch();
        this.loadUsers();
        this.loadProjects();
        this.loadEmployees();
      },
      error: () => { this.state = 'error'; }
    }));
  }

  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
    this.panelSearch$.complete();
    this.newProjSearch$.complete();
  }

  /** Debounced project look-ups for the two "find a project" boxes. */
  private setupSearch(): void {
    const lookup = (q: string) => q
      ? this.api.qaqcAccessProjects(q).pipe(catchError(() => of(null)))
      : of({ success: true, data: [] });
    const rows = (res: any): QaProject[] => (res?.success && Array.isArray(res.data) ? res.data : []);
    this.subs.push(
      this.panelSearch$.pipe(debounceTime(250), distinctUntilChanged(), switchMap(q => { this.pBusy = !!q; return lookup(q); }))
        .subscribe(res => { this.pBusy = false; this.pResults = rows(res); }),
      this.newProjSearch$.pipe(debounceTime(250), distinctUntilChanged(), switchMap(q => { this.newProjBusy = !!q; return lookup(q); }))
        .subscribe(res => { this.newProjBusy = false; this.newProjResults = rows(res); })
    );
  }

  async setTab(t: Tab): Promise<void> {
    if (this.panel && this.dirty && !(await this.confirmLeaveUnsaved())) { return; }
    this.panel = null;
    this.tab = t;
    if (t === 'activity') { this.loadAudit(); }
    if (t === 'projects' && !this.sel && this.projects.length) { this.pickProject(this.projects[0]); }
  }

  // ── dialogs (SweetAlert2 — global z-index fix in styles.css keeps them on top) ──
  private async ask(o: { title: string; html: string; confirm: string; icon?: SweetAlertIcon; danger?: boolean }): Promise<boolean> {
    const res = await Swal.fire({
      title: o.title,
      html: o.html,
      icon: o.icon ?? (o.danger ? 'warning' : 'question'),
      showCancelButton: true,
      confirmButtonText: o.confirm,
      cancelButtonText: 'Cancel',
      reverseButtons: true,
      focusCancel: !!o.danger,
      confirmButtonColor: o.danger ? '#dc2626' : '#0f6b50',
      cancelButtonColor: '#64748b',
      theme: this.swalTheme()
    });
    return res.isConfirmed;
  }
  /** Follow the portal's own dark mode (a body class), not the OS setting. */
  private swalTheme(): 'dark' | 'light' { return document.body.classList.contains('dark-theme') ? 'dark' : 'light'; }
  /** Names go into the dialog as HTML — escape them. */
  private esc(v: unknown): string {
    return (v ?? '').toString().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
  }
  private confirmLeaveUnsaved(): Promise<boolean> {
    return this.ask({
      title: 'Unsaved changes',
      html: `You changed the access of <b>${this.esc(this.panel?.name)}</b> but did not save.<br>Leave without saving?`,
      confirm: 'Leave without saving', icon: 'warning', danger: true
    });
  }

  // ═════════════ LOADERS ═════════════
  loadUsers(): void {
    this.usersLoading = true;
    this.subs.push(this.api.qaqcAccessUsers().subscribe({
      next: (res: any) => {
        this.usersLoading = false;
        this.users = res?.success && Array.isArray(res.data) ? res.data : [];
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load the people list.'); }
      },
      error: () => { this.usersLoading = false; this.toastr.error('Could not load the people list.'); }
    }));
  }

  loadProjects(): void {
    this.projLoading = true;
    this.subs.push(this.api.qaqcAccessProjects('').subscribe({
      next: (res: any) => {
        this.projLoading = false;
        this.projects = res?.success && Array.isArray(res.data) ? res.data : [];
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load the projects.'); }
        if (this.sel) {
          const fresh = this.projects.find(p => p.projectCode === this.sel!.projectCode);
          if (fresh) { this.sel = fresh; }
        }
      },
      error: () => { this.projLoading = false; this.toastr.error('Could not load the projects.'); }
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
      error: () => { /* pickers stay empty */ }
    }));
  }
  matches(q: string, exclude?: Set<string>): Emp[] {
    const s = q.trim().toLowerCase();
    if (!s) { return []; }
    const words = s.split(/\s+/);
    return this.employees
      .filter(e => !exclude?.has(e.idValue) && words.every(w => (e.description + ' ' + e.idValue).toLowerCase().includes(w)))
      .slice(0, 30);
  }

  // ═════════════ PEOPLE ═════════════
  /** Resigned, or an id that is not in the employee table. */
  isGone(status: string | null | undefined): boolean {
    const s = (status || '').trim();
    return !s || /resign|terminat|abscond|inactive|left/i.test(s);
  }
  isNothing(u: QaUser): boolean { return u.hasMenu === 'Y' && u.isAll !== 'Y' && !u.projectCount; }

  get counts(): Record<Filter, number> {
    const u = this.users;
    return {
      all: u.length,
      every: u.filter(x => x.isAll === 'Y').length,
      limited: u.filter(x => x.isAll !== 'Y' && x.projectCount > 0).length,
      nothing: u.filter(x => this.isNothing(x)).length,
      nomenu: u.filter(x => x.hasMenu !== 'Y').length,
      attention: u.filter(x => this.isNothing(x) || x.hasMenu !== 'Y').length
    };
  }

  get filteredUsers(): QaUser[] {
    const q = this.peopleQuery.trim().toLowerCase();
    const f = this.filter;
    return this.users
      .filter(u =>
        (f === 'all' ||
         (f === 'every' && u.isAll === 'Y') ||
         (f === 'limited' && u.isAll !== 'Y' && u.projectCount > 0) ||
         (f === 'nothing' && this.isNothing(u)) ||
         (f === 'nomenu' && u.hasMenu !== 'Y') ||
         (f === 'attention' && (this.isNothing(u) || u.hasMenu !== 'Y'))) &&
        (!q || [u.employeeName, u.userId, u.department, u.designation].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => {
        const byName = (a.employeeName || a.userId).localeCompare(b.employeeName || b.userId);
        if (this.sortKey === 'projects') {
          // all-projects people first, then by how many projects, then by name
          const wa = a.isAll === 'Y' ? 1e6 : (a.projectCount || 0), wb = b.isAll === 'Y' ? 1e6 : (b.projectCount || 0);
          return wb - wa || byName;
        }
        if (this.sortKey === 'recent') {
          return (Date.parse(b.since || '') || 0) - (Date.parse(a.since || '') || 0) || byName;
        }
        return byName;
      });
  }

  /** The summary tiles above the list: they filter the list when clicked. */
  get attention(): number { return this.counts.attention; }          // sees nothing, or cannot open the dashboard yet
  setAttention(): void { this.filter = 'attention'; }
  isAttentionOn(): boolean { return this.filter === 'attention'; }

  /** One of six avatar colours, the same for the same person every time. */
  avatarTone(id: string | null | undefined): number {
    let h = 0;
    for (const ch of (id || '')) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; }
    return h % 6;
  }
  isLeave(status: string | null | undefined): boolean { return /leave/i.test(status || ''); }

  /** The main status chip of a person. */
  chip(u: { isAll: string; projectCount?: number; hasMenu: string }): { cls: string; text: string; icon: string } {
    if (u.isAll === 'Y') { return { cls: 'all', text: 'All projects', icon: 'fa-globe' }; }
    const n = u.projectCount || 0;
    if (n > 0) { return { cls: 'some', text: n + (n === 1 ? ' project' : ' projects'), icon: 'fa-diagram-project' }; }
    if (u.hasMenu === 'Y') { return { cls: 'none', text: 'No projects · sees nothing', icon: 'fa-eye-slash' }; }
    return { cls: 'idle', text: 'No projects', icon: 'fa-minus' };
  }

  // ═════════════ MANAGE PANEL ═════════════
  openManage(u: QaUser | null): void {
    this.pQuery = '';
    this.pResults = [];
    this.empQuery = '';
    this.panel = u
      ? { userId: u.userId, name: this.tc(u.employeeName) || u.userId, department: u.department, designation: u.designation, status: u.status,
          hasMenu: u.hasMenu === 'Y', isNew: false, loading: true, saving: false, isAll: u.isAll === 'Y', projects: [], origAll: u.isAll === 'Y', origKey: '' }
      : { userId: '', name: '', department: null, designation: null, status: 'ACTIVE', hasMenu: false,
          isNew: true, loading: false, saving: false, isAll: false, projects: [], origAll: false, origKey: '' };
    if (u) { this.loadPanel(u.userId); }
  }

  pickEmployee(e: Emp): void {
    if (!this.panel) { return; }
    this.empQuery = '';
    this.empDdOpen = false;
    const known = this.users.find(u => u.userId === e.idValue);
    Object.assign(this.panel, {
      userId: e.idValue, name: this.tc(e.description) || e.idValue, department: known?.department ?? null, designation: known?.designation ?? null,
      status: known ? known.status : 'ACTIVE', hasMenu: known?.hasMenu === 'Y', loading: true
    });
    this.loadPanel(e.idValue);
  }

  private loadPanel(userId: string): void {
    this.subs.push(this.api.qaqcAccessUserAccess(userId).subscribe({
      next: (res: any) => {
        const p = this.panel;
        if (!p || p.userId !== userId) { return; }
        p.loading = false;
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load this person.'); return; }
        const info = res.data?.info || {};
        p.name = this.tc(info.employeeName) || p.name;
        p.department = info.department ?? p.department;
        p.designation = info.designation ?? p.designation;
        p.status = info.status ?? p.status;
        p.hasMenu = info.hasMenu === 'Y';
        p.isAll = info.isAll === 'Y';
        p.projects = (res.data?.projects || []).map((r: any) => ({ projectCode: r.projectCode, projectName: r.projectName, projectLabel: r.projectLabel }));
        p.origAll = p.isAll;
        p.origKey = this.keyOf(p.projects);
      },
      error: () => { if (this.panel) { this.panel.loading = false; } this.toastr.error('Could not load this person.'); }
    }));
  }

  private keyOf(list: ProjectRef[]): string { return list.map(x => x.projectCode).sort().join('|'); }
  get dirty(): boolean {
    const p = this.panel;
    return !!p && !!p.userId && !p.loading && (p.isAll !== p.origAll || this.keyOf(p.projects) !== p.origKey);
  }

  async closePanel(): Promise<void> {
    if (this.dirty && !(await this.confirmLeaveUnsaved())) { return; }
    this.panel = null;
  }

  toggleAll(): void { if (this.panel && this.canEdit && !this.panel.loading) { this.panel.isAll = !this.panel.isAll; } }

  /** What the search box lists: matches while typing, otherwise the projects already in use. */
  get panelOptions(): QaProject[] {
    const have = new Set((this.panel?.projects || []).map(p => p.projectCode));
    return (this.pQuery.trim() ? this.pResults : this.projects).filter(p => !have.has(p.projectCode)).slice(0, 40);
  }
  onPanelSearch(v: string): void { this.pDdOpen = true; this.panelSearch$.next(v.trim()); }
  addPanelProject(p: QaProject): void {
    if (!this.panel || !this.canEdit) { return; }
    if (!this.panel.projects.some(x => x.projectCode === p.projectCode)) {
      this.panel.projects = [...this.panel.projects, { projectCode: p.projectCode, projectName: p.projectName, projectLabel: p.projectLabel }];
    }
    this.pQuery = '';
    this.pResults = [];
    this.panelSearch$.next('');
  }
  removePanelProject(code: string): void {
    if (this.panel && this.canEdit) { this.panel.projects = this.panel.projects.filter(p => p.projectCode !== code); }
  }

  async savePanel(): Promise<void> {
    const p = this.panel;
    if (!p || !this.canEdit || p.saving || !p.userId || !this.dirty) { return; }
    const who = `<b>${this.esc(p.name)}</b> <small>(${this.esc(p.userId)})</small>`;
    let html: string;
    let danger = false;
    if (p.isAll) {
      html = `${who}<br>will see <b>ALL projects</b> on the QA/QC dashboard, including projects added later.`;
      danger = true;
    } else if (p.projects.length) {
      html = `${who}<br>will see only <b>${p.projects.length}</b> ${p.projects.length === 1 ? 'project' : 'projects'}:<br>` +
             `<small>${p.projects.map(x => this.esc(x.projectLabel || x.projectCode)).join(' · ')}</small>`;
    } else {
      html = `${who}<br>will see <b>nothing</b> on the QA/QC dashboard (no project is chosen).`;
      danger = true;
    }
    if (!p.hasMenu) { html += '<br><small>They do not hold the QA/QC dashboard menu yet, so they cannot open it until it is granted in Menu Management.</small>'; }
    if (!(await this.ask({ title: 'Save project access?', html, confirm: 'Save access', danger }))) { return; }

    p.saving = true;
    this.subs.push(this.api.qaqcAccessSaveUserAccess({
      userId: p.userId, isAll: p.isAll ? 'Y' : 'N', projectCodes: p.projects.map(x => x.projectCode)
    }).subscribe({
      next: (res: any) => {
        p.saving = false;
        if (res?.success) {
          this.toastr.success(res.message || 'Access saved');
          this.panel = null;
          this.loadUsers();
          this.loadProjects();
          if (this.sel) { this.loadProjectUsers(); }
        } else {
          this.toastr.error(res?.message || 'Could not save access.');
        }
      },
      error: () => { p.saving = false; this.toastr.error('Could not save access.'); }
    }));
  }

  // ═════════════ PROJECTS TAB ═════════════
  /** Configured projects, plus the one just picked from the search (not configured yet). */
  get projectList(): QaProject[] {
    return this.sel && !this.projects.some(p => p.projectCode === this.sel!.projectCode) ? [this.sel, ...this.projects] : this.projects;
  }
  get allUsersCount(): number { return this.users.filter(u => u.isAll === 'Y').length; }

  pickProject(p: QaProject): void {
    this.sel = p;
    this.projUsers = [];
    this.addList = [];
    this.addQuery = '';
    this.projUserQuery = '';
    this.loadProjectUsers();
  }

  loadProjectUsers(): void {
    const sel = this.sel;
    if (!sel) { return; }
    this.projUsersLoading = true;
    this.subs.push(this.api.qaqcAccessProjectUsers(sel.projectCode).subscribe({
      next: (res: any) => {
        if (this.sel?.projectCode !== sel.projectCode) { return; }
        this.projUsersLoading = false;
        this.projUsers = res?.success && Array.isArray(res.data) ? res.data : [];
        if (!res?.success) { this.toastr.error(res?.message || 'Could not load the people of this project.'); }
      },
      error: () => { this.projUsersLoading = false; this.toastr.error('Could not load the people of this project.'); }
    }));
  }

  get filteredProjUsers(): ProjectUser[] {
    const q = this.projUserQuery.trim().toLowerCase();
    return this.projUsers.filter(u => !q || [u.employeeName, u.userId, u.department, u.designation].join(' ').toLowerCase().includes(q));
  }
  get explicitCount(): number { return this.projUsers.filter(u => u.viaAll !== 'Y').length; }
  get viaAllCount(): number { return this.projUsers.filter(u => u.viaAll === 'Y').length; }
  get existingIds(): Set<string> { return new Set([...this.projUsers.map(u => u.userId), ...this.addList.map(a => a.idValue)]); }

  onNewProjSearch(v: string): void { this.newProjDdOpen = true; this.newProjSearch$.next(v.trim()); }
  chooseNewProject(p: QaProject): void {
    this.newProjQuery = '';
    this.newProjResults = [];
    this.newProjDdOpen = false;
    this.newProjSearch$.next('');
    this.pickProject(this.projects.find(x => x.projectCode === p.projectCode) || p);
  }

  queueAdd(e: Emp): void {
    if (!this.addList.some(a => a.idValue === e.idValue)) { this.addList = [...this.addList, e]; }
    this.addQuery = '';
    this.addDdOpen = false;
  }
  unqueue(e: Emp): void { this.addList = this.addList.filter(a => a.idValue !== e.idValue); }

  addQueued(): void {
    if (!this.sel || !this.addList.length || this.adding || !this.canEdit) { return; }
    this.adding = true;
    this.subs.push(this.api.qaqcAccessAddProjectUsers({ projectCode: this.sel.projectCode, userIds: this.addList.map(a => a.idValue) }).subscribe({
      next: (res: any) => {
        this.adding = false;
        if (res?.success) {
          const n = Number(res.data) || 0;
          this.toastr.success(res.message || `${n} ${n === 1 ? 'person' : 'people'} added`);
          this.addList = [];
          this.loadProjectUsers();
          this.loadProjects();
          this.loadUsers();
        } else { this.toastr.error(res?.message || 'Could not add the people.'); }
      },
      error: () => { this.adding = false; this.toastr.error('Could not add the people.'); }
    }));
  }

  async removeUser(u: ProjectUser): Promise<void> {
    if (!this.sel || !this.canEdit || u.viaAll === 'Y') { return; }
    const ok = await this.ask({
      title: 'Remove from this project?',
      html: `<b>${this.esc(this.tc(u.employeeName) || u.userId)}</b> <small>(${this.esc(u.userId)})</small><br>` +
            `will no longer see <b>${this.esc(this.sel.projectLabel || this.sel.projectCode)}</b> on the QA/QC dashboard.`,
      confirm: 'Remove', danger: true
    });
    if (!ok) { return; }
    this.busyUser = u.userId;
    this.subs.push(this.api.qaqcAccessRemoveProjectUser({ projectCode: this.sel.projectCode, userId: u.userId }).subscribe({
      next: (res: any) => {
        this.busyUser = '';
        if (res?.success) {
          this.projUsers = this.projUsers.filter(x => x.userId !== u.userId);
          this.toastr.success('Removed from the project');
          this.loadProjects();
          this.loadUsers();
        } else { this.toastr.error(res?.message || 'Could not remove.'); }
      },
      error: () => { this.busyUser = ''; this.toastr.error('Could not remove.'); }
    }));
  }

  // ═════════════ ACTIVITY ═════════════
  loadAudit(): void {
    this.auditLoading = true;
    this.subs.push(this.api.qaqcAccessAuditLog(500).subscribe({
      next: (res: any) => {
        this.auditLoading = false;
        this.audit = res?.success && Array.isArray(res.data) ? res.data : [];
      },
      error: () => { this.auditLoading = false; this.toastr.error('Could not load activity.'); }
    }));
  }
  get filteredAudit(): AuditRow[] {
    const q = this.auditQuery.trim().toLowerCase();
    return this.audit.filter(a =>
      (this.auditAction === 'ALL' || (this.auditAction === 'ALL_' ? a.action.startsWith('ALL_') : a.action === this.auditAction)) &&
      (!q || [a.projectCode, a.userId, a.userName, a.actor, a.actorName, a.details].join(' ').toLowerCase().includes(q)));
  }
  actionLabel(a: string): string {
    return ({ ADD: 'Project added', REMOVE: 'Project removed', ALL_ON: 'All projects: on', ALL_OFF: 'All projects: off', SEED: 'Loaded from register',
              MENU_GRANT: 'Dashboard menu given', ID_FIX: 'Employee ID corrected' } as any)[a] || a;
  }
  actionIcon(a: string): string {
    return ({ ADD: 'fa-plus', REMOVE: 'fa-minus', ALL_ON: 'fa-globe', ALL_OFF: 'fa-globe', SEED: 'fa-file-import',
              MENU_GRANT: 'fa-key', ID_FIX: 'fa-pen' } as any)[a] || 'fa-pen';
  }

  // ═════════════ shared ═════════════
  @HostListener('document:click')
  closeDropdowns(): void { this.empDdOpen = this.pDdOpen = this.newProjDdOpen = this.addDdOpen = false; }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.panel) { this.closePanel(); }
    this.closeDropdowns();
  }

  @HostListener('window:beforeunload', ['$event'])
  onUnload(e: BeforeUnloadEvent): void { if (this.dirty) { e.preventDefault(); } }

  tc(v: string | null | undefined): string {
    return (v || '').toLowerCase().replace(/(^|[\s.'(/&-])\p{L}/gu, c => c.toUpperCase())
      .replace(/\b(It|Hr|Hod|Ced|Qa|Qc|Qs|Qaqc|Mep|Pmc|Dpr|Cad|Pmv|Fmt|Mis|Wir|Mir|Pm|Gm|Agm|Ceo|Cdo|Dgm|Ed)\b/g, w => w.toUpperCase());
  }
  initials(n: string | null | undefined): string {
    const p = (n || '').trim().split(/\s+/).filter(Boolean);
    return ((p[0]?.[0] || '?') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  private static readonly MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  fmtDate(v: string | null | undefined, withTime = false): string {
    const d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) { return ''; }
    const base = String(d.getDate()).padStart(2, '0') + ' ' + QaqcAccessComponent.MON[d.getMonth()] + ' ' + d.getFullYear();
    if (!withTime) { return base; }
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
    return base + ', ' + (h % 12 || 12) + ':' + m + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  trackUser = (_: number, u: { userId: string }) => u.userId;
  trackProject = (_: number, p: { projectCode: string }) => p.projectCode;
}
