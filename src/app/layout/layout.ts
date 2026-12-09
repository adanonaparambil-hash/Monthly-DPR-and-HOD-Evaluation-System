import { Component, OnInit, HostListener, OnDestroy, AfterViewInit, ElementRef, NgZone, inject } from '@angular/core';
import { homeRouteFor } from '../utils/home-route';
import { CommonModule } from '@angular/common';
import { Router, RouterOutlet, RouterLink, RouterLinkActive, NavigationEnd } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { filter } from 'rxjs/operators';
import { Theme, ThemeName } from '../services/theme';
import { Api } from '../services/api';
import { AuthService } from '../services/auth.service';
import { SessionMonitorComponent } from '../components/session-monitor.component';
import { AvatarUtil } from '../utils/avatar.util';
import { NoticePopupComponent } from '../components/notice-popup/notice-popup.component';
import { NoticePopupService } from '../services/notice-popup.service';
import { AiAssistantComponent } from '../ai-assistant/ai-assistant.component';
import { CelebrationOverlayComponent } from '../components/celebration-overlay/celebration-overlay.component';
import { I18nService } from '../i18n/i18n.service';
import { TPipe } from '../i18n/t.pipe';
import { WhatsNewComponent } from '../whats-new/whats-new.component';
import { TourComponent } from '../whats-new/tour.component';
import { WhatsNewService } from '../whats-new/whats-new.service';
import { isLeaveOtUser } from '../guards/leave-ot-pilot';
import { isDprHoursExceptionUser } from '../guards/dpr-hours-exception-access';
import { ThemeStudioComponent } from '../components/theme-studio/theme-studio.component';

/** Sidebar: menu-master name → Font Awesome icon (first match wins). */
const NAV_ICONS: [RegExp, string][] = [
  [/PMC|PROJECT MANAGEMENT/, 'fa-helmet-safety'],
  [/VARIATION/, 'fa-code-branch'],
  [/FINANCE|ACCOUNT|PAYMENT/, 'fa-wallet'],
  [/QAQC|QA\/QC|QUALITY/, 'fa-shield-halved'],
  [/WIR|INSPECTION/, 'fa-clipboard-check'],
  [/MIR|MATERIAL/, 'fa-boxes-stacked'],
  [/CAD|DRAWING|DESIGN/, 'fa-compass-drafting'],
  [/PURCHASE|PROCURE|LPO|GRN/, 'fa-bag-shopping'],
  [/SUPPLIER|VENDOR/, 'fa-truck-field'],
  [/\bHR\b|HUMAN|EMPLOYEE/, 'fa-id-card'],
  [/FACILIT|ASSET/, 'fa-building'],
  [/REPORT/, 'fa-file-lines'],
  [/DASHBOARD|ANALYTIC/, 'fa-chart-simple']
];
/** Sidebar tile colours — light tints that read on the dark teal gradient. */
const NAV_COLORS = ['#34d399', '#38bdf8', '#818cf8', '#fbbf24', '#fb7185', '#a78bfa'];

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, SessionMonitorComponent, NoticePopupComponent, AiAssistantComponent, CelebrationOverlayComponent, TPipe, WhatsNewComponent, TourComponent, ThemeStudioComponent],
  templateUrl: './layout.html',
  styleUrls: ['./layout.css', './layout-theme-engine.css'],
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('300ms ease-in', style({ opacity: 1 }))
      ])
    ]),
    trigger('slideDown', [
      transition(':enter', [
        style({ transform: 'translateY(-10px)', opacity: 0 }),
        animate('200ms ease-out', style({ transform: 'translateY(0)', opacity: 1 }))
      ]),
      transition(':leave', [
        animate('200ms ease-in', style({ transform: 'translateY(-10px)', opacity: 0 }))
      ])
    ])
  ]
})
export class layout implements OnInit, OnDestroy, AfterViewInit {
  isDarkMode = false;
  showThemePicker = false;
  showNotifications = false;
  showProfile = false;
  sidebarCollapsed = false;
  currentRoute = '';
  isExitFormMenuOpen = false;
  isProductivityMenuOpen = false;
  isMPRMenuOpen = false;
  isAPRMenuOpen = false;
  isDPRMenuOpen = false;
  isApprovalsMenuOpen = false;
  isPastReportsMenuOpen = false;
  /** Leave + OT menus: live pilot users only for now — list / on-off switch in guards/leave-ot-pilot.ts */
  readonly showLeaveMenus = isLeaveOtUser();
  readonly showOtMenus = isLeaveOtUser();
  readonly showLeaveApplicationMenu = true;
  /** System Master → DPR Hours Exceptions: IT only for now (list in guards/dpr-hours-exception-access.ts; the database checks again) */
  readonly showDprHoursException = isDprHoursExceptionUser();
  readonly showOtRequestMenu = true;
  /** Staff OT Approvals menu: HODs only (plus the Operations approvers who confirm HOD-approved OT).
      Decided by the database (OtRequest/GetAccess → PKG_OTFORM: HOD master / TS_STAFF_OT_APPROVER), session 'H' as the fallback. */
  otApprover = false;
  get showOtApprovals(): boolean { return this.showOtMenus && (this.isHod || this.otApprover); }
  /** Arabic pilot: the EN / ع switch in the header. Set false to hide it (the app then stays English). */
  readonly showLangToggle = false;
  readonly i18n = inject(I18nService);
  /** "What's new": new-module announcements + tours (content in whats-new/whats-new.data.ts) */
  readonly whatsNew = inject(WhatsNewService);
  get whatsNewUnseen(): number { return this.whatsNew.unseen.length; }
  isSystemMasterMenuOpen = false;
  isFormServicesMenuOpen = false;
  isDPROnlyMode = false; // New property to control DPR-only mode

  notificationCount = 0;
  hasNewNotifications = false;
  notifications: any[] = [];
  isLoadingNotifications = false;
  notificationsLoaded = false;

  // Polling interval reference
  private notificationCountInterval: any;

  userSession = JSON.parse(localStorage.getItem('current_user') || '{}');

  // Role flags derived from session (isHOD: 'E' employee, 'C' CED, 'H' HOD)
  get isEmployee(): boolean {
    const code = (this.userSession?.isHOD || '').toString().toUpperCase();
    return code === 'E';
  }

  get isHod(): boolean {
    const code = (this.userSession?.isHOD || '').toString().toUpperCase();
    return code === 'H';
  }

  get isCed(): boolean {
    const code = (this.userSession?.isHOD || '').toString().toUpperCase();
    return code === 'C';
  }

  /** Non-HOD users who are still allowed the Employee Master menu (with edit) */
  private readonly employeeMasterUsers = ['ADN3549', 'ITS48', 'ITS16', 'AIS462'];

  get isEmployeeMasterUser(): boolean {
    const id = (this.userSession?.empId ?? this.userSession?.employeeId ??
                this.userSession?.userId ?? this.userSession?.id ?? '')
               .toString().toUpperCase().trim();
    return this.employeeMasterUsers.includes(id);
  }

  /* Finance (supplier payment reports) has NO flag here on purpose.
     Visibility comes from the menu master — FINANCE (121) with Supplier
     Payment Forecast (122) and Supplier Overdue Aging (123) under it — and is
     rendered by the dynamic menuTree, so access is granted per user in the
     database rather than by editing this file. */

  /** Purchase Dashboard visibility — driven by getUserMenus API response */
  isPurchaseDashboardUser = false;

  /**
   * Kept only so nothing referencing it breaks — WIR Reports no longer uses it.
   * It is a menu-master item (under QAQC) and renders through menuTree, so its
   * visibility comes from TS_USER_MENU_ACCESS like every other dynamic menu.
   */
  isWirReportUser = false;
  
  /** Log Analytics visibility — accessible to all users */
  get isLogAnalyticsUser(): boolean {
    return true;
  }
  
  /** All user menus from API */
  userMenus: any[] = [];

  /** Parent → children tree built from userMenus (parentId linkage) */
  menuTree: any[] = [];

  /** Expanded/collapsed state per parent menuId */
  openMenuGroups: { [menuId: number]: boolean } = {};

  toggleMenuGroup(menuId: number, event?: Event): void {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    this.openMenuGroups[menuId] = !this.openMenuGroups[menuId];
  }

  /**
   * The in-app route stored on a group PARENT itself (QAQC → /qaqc-weekly), or null.
   * External addresses and rows without a URL return null, so every other group keeps
   * its old behaviour: a click only expands / collapses it.
   */
  groupRoute(menu: any): string | null {
    const raw = (menu?.menuUrl ?? '').toString().trim();
    if (!raw || this.isExternalMenu(menu) || /^https?:\/\//i.test(raw)) { return null; }
    const mapped = this.LEGACY_MENU_ROUTES[raw.toLowerCase()] || raw;
    return mapped.startsWith('/') ? mapped : `/${mapped}`;
  }

  hasGroupRoute(menu: any): boolean { return !!this.groupRoute(menu); }

  /**
   * Click on a group's name. With a route of its own the group opens that page and expands;
   * clicking it again while already on that page collapses it. The arrow always just toggles.
   */
  onMenuGroupClick(menu: any, event: Event): void {
    const route = this.groupRoute(menu);
    if (!route) { this.toggleMenuGroup(menu.menuId, event); return; }
    event.preventDefault();
    event.stopPropagation();
    if (this.currentRoute.split('?')[0].split('#')[0] === route) {
      this.openMenuGroups[menu.menuId] = !this.openMenuGroups[menu.menuId];
      return;
    }
    this.openMenuGroups[menu.menuId] = true;
    this.closeSidebarOnMobile();
    this.router.navigate([route]);
  }

  // ── Sidebar presentation (sections, tiles, icons) ─────────────────────────
  // The menu master only stores names and URLs, so the icon and tile colour
  // are chosen from the name. Unknown names get a neutral icon and a stable
  // colour (same name → same colour on every load).

  /** The icon set in Menu Management (TM_MENU_MASTER.ICON) when valid, else one chosen from the name. */
  menuIcon(menu: any): string {
    const i = (menu?.icon ?? '').toString().trim();
    return /^fa-[a-z0-9-]+$/.test(i) ? i : this.navIcon(menu?.menuName);
  }

  navIcon(name: unknown): string {
    const n = (name ?? '').toString().toUpperCase();
    const hit = NAV_ICONS.find(([re]) => re.test(n));
    return hit ? hit[1] : 'fa-layer-group';
  }

  navColor(name: unknown): string {
    const n = (name ?? '').toString().trim().toUpperCase();
    let h = 0;
    for (let i = 0; i < n.length; i++) { h = (h * 31 + n.charCodeAt(i)) >>> 0; }
    return NAV_COLORS[h % NAV_COLORS.length];
  }

  private isPlainRoot(m: any): boolean {
    return !m?.children?.length && !!m?.menuUrl && !m.menuUrl.toLowerCase().includes('purchase-dashboard');
  }

  /** Menu-master roots named "... Dashboard" (e.g. CAD Dashboard) → Overview section. */
  get navDashRoots(): any[] {
    return this.menuTree.filter(m => this.isPlainRoot(m) && /DASHBOARD/i.test(m.menuName || ''));
  }

  /** Everything else from the menu master → Workspace section (groups + plain links). */
  get navWorkMenus(): any[] {
    return this.menuTree.filter(m => m?.children?.length > 0 || (this.isPlainRoot(m) && !/DASHBOARD/i.test(m.menuName || '')));
  }

  /** A menu-master group is highlighted when the current page is one of its children. */
  isMenuGroupActive(menu: any): boolean {
    const own = this.groupRoute(menu);
    if (own && this.currentRoute.split('?')[0].split('#')[0] === own) { return true; }
    return (menu?.children || []).some((c: any) => !this.isExternalMenu(c) && !!c.menuUrl && this.currentRoute.includes(c.menuUrl));
  }

  /** Build the two-level tree: parentId == null are roots, others nest under their parent */
  private buildMenuTree(menus: any[]): any[] {
    const byOrder = (a: any, b: any) => (a.menuOrder ?? 0) - (b.menuOrder ?? 0);

    const roots = menus.filter(m => m.parentId == null);

    // Children whose parent is missing/not visible get promoted to root so they are never lost
    const orphans = menus.filter(m =>
      m.parentId != null && !menus.some(p => p.menuId === m.parentId)
    );

    return [...roots, ...orphans]
      .map(root => {
        const children = menus.filter(c => c.parentId === root.menuId).sort(byOrder);
        // children stays the flat list (route matching, breadcrumbs); navItems is what the sidebar draws
        return { ...root, children, navItems: this.groupNavItems(children, root.menuId) };
      })
      .sort(byOrder);
  }

  /**
   * The sidebar shows the NCR forms (NCR Issued, NCR Disposition And Acceptance, NCR Request And Closure) under one
   * collapsible "NCR Report" sub-menu. The menu master stays flat — only the drawing is grouped — so access rights,
   * routes and breadcrumbs are untouched. Built once per menu load so the sidebar does not re-render on every change.
   */
  private groupNavItems(children: any[], parentId: number): { leaf?: any; group?: { id: string; name: string; items: any[] } }[] {
    const isNcr = (c: any) => /^ncr\b/i.test((c?.menuName ?? '').toString().trim());
    const ncr = children.filter(isNcr);
    if (ncr.length < 2) { return children.map(c => ({ leaf: c })); }
    const out: { leaf?: any; group?: { id: string; name: string; items: any[] } }[] = [];
    let placed = false;
    for (const c of children) {
      if (!isNcr(c)) { out.push({ leaf: c }); continue; }
      if (!placed) { out.push({ group: { id: 'ncr-' + parentId, name: 'NCR Report', items: ncr } }); placed = true; }
    }
    return out;
  }

  /** open state of the sidebar sub-groups; undefined = open only while one of its pages is the current page */
  openSubGroups: { [id: string]: boolean } = {};

  isSubActive(g: { items: any[] }): boolean {
    return g.items.some((c: any) => !this.isExternalMenu(c) && !!c.menuUrl && this.currentRoute.includes(c.menuUrl));
  }

  isSubOpen(g: { id: string; items: any[] }): boolean {
    return this.openSubGroups[g.id] ?? this.isSubActive(g);
  }

  toggleSubGroup(g: { id: string; items: any[] }, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.openSubGroups[g.id] = !this.isSubOpen(g);
  }

  /** Load user menus and set purchase dashboard visibility */
  private loadUserMenus(): void {
    const userId = this.userSession?.userId ?? this.userSession?.id ?? this.userSession?.empId;
    if (!userId) return;
    this.api.getUserMenus(userId).subscribe({
      next: (res: any) => {
        const menus: any[] = Array.isArray(res) ? res : (res?.data ?? []);

        // Store all menus for dynamic rendering.
        //
        // WIR Report is NO LONGER excluded here. It used to be, because it had
        // its own hard-coded link further up the sidebar. The moment it was
        // given a parent in the menu master (QAQC), that exclusion removed it
        // from the tree and left QAQC standing there with no children at all.
        this.userMenus = menus.filter((m: any) =>
          (m.canView ?? 'Y') === 'Y' &&
          (m.isActive ?? 'Y') === 'Y'
        );

        // Build the parent/child sidebar tree
        this.menuTree = this.buildMenuTree(this.userMenus);

        // Show Purchase Dashboard if any menu entry has the purchase-dashboard URL and canView = 'Y'
        this.isPurchaseDashboardUser = menus.some((m: any) =>
          (m.menuUrl ?? '').toLowerCase().includes('purchase-dashboard') &&
          (m.canView ?? 'Y') === 'Y' &&
          (m.isActive ?? 'Y') === 'Y'
        );

        // Show WIR Reports only for users whose menu list contains the app-wir-report entry
        this.isWirReportUser = menus.some((m: any) =>
          (m.menuUrl ?? '').toLowerCase().includes('wir-report') &&
          (m.canView ?? 'Y') === 'Y' &&
          (m.isActive ?? 'Y') === 'Y'
        );

        // What's new: announce only modules this user can open
        this.whatsNew.setUser(String(userId), this.userMenus.map((m: any) => (m.menuUrl ?? '').toString()));
      },
      error: () => {
        // On error, default to no access (secure by default)
        this.isPurchaseDashboardUser = false;
        this.isWirReportUser = false;
        this.userMenus = [];
        this.menuTree = [];
        this.whatsNew.setUser(String(userId), []);
      }
    });
  }


  // ── Sidebar profile card ──────────────────────────────────────────────────
  /** True only when the session carries a real photo; otherwise the card shows initials. */
  hasAvatarPhoto = !!(this.userSession?.profileImageBase64 || '').toString().trim();
  isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

  @HostListener('window:online') onOnline(): void { this.isOnline = true; }
  @HostListener('window:offline') onOffline(): void { this.isOnline = false; }

  /** "ADAN ONAPARAMBIL" → "Adan Onaparambil" (session names are upper-case). */
  get userDisplayName(): string {
    const n = (this.userProfile?.name || '').toString().trim();
    return n ? n.toLowerCase().replace(/(^|[\s.'-])\p{L}/gu, (c: string) => c.toUpperCase()) : 'My account';
  }
  get userInitials(): string {
    const w = (this.userProfile?.name || '').toString().trim().split(/\s+/).filter(Boolean);
    return ((w[0]?.[0] || '') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase() || '?';
  }
  /** Designation, falling back to department. */
  get userSubline(): string {
    return this.titleCase(this.userProfile?.role || this.userSession?.department || '');
  }

  // ── Header ────────────────────────────────────────────────────────────────
  private titleCase(v: unknown): string {
    return (v ?? '').toString().trim().toLowerCase().replace(/(^|[\s.'(/-])\p{L}/gu, (c: string) => c.toUpperCase())
      .replace(/\b(It|Hr|Hod|Ced|Qa|Qc|Qaqc|Mep|Pmc|Dpr|Cad)\b/g, (w: string) => w.toUpperCase());
  }
  /** Pill: first two words of the name ("Vinod Pachupillai"). */
  get userShortName(): string {
    const w = this.userDisplayName.split(/\s+/);
    return w.slice(0, 2).join(' ');
  }
  private get userDept(): string { return this.titleCase(this.userSession?.department); }
  private get userRoleTitle(): string { return this.titleCase(this.userProfile?.role); }
  /** Pill subline: "IT · Assistant General Manager". */
  get userHeaderSub(): string { return [this.userDept, this.userRoleTitle].filter(Boolean).join(' · '); }
  /** Menu subline: "Assistant General Manager · IT". */
  get userMenuSub(): string { return [this.userRoleTitle, this.userDept].filter(Boolean).join(' · '); }
  get roleLabel(): string { return this.isCed ? 'CED account' : this.isHod ? 'HOD account' : 'Employee account'; }

  /** Breadcrumb above the page title, following the sidebar sections. */
  get breadcrumb(): string[] {
    const r = (this.currentRoute || '').split('?')[0].split('#')[0];
    const has = (...p: string[]) => p.some(x => r === x || r.startsWith(x + '/'));
    if (has('/dpr-employee-dashboard', '/dpr-hod-dashboard', '/ced-dpr-analytics', '/ced-dashboard', '/ced-dashboard-new',
            '/purchase-dashboard', '/employee-dashboard', '/hod-dashboard', '/dashboard')) { return ['Overview', 'Dashboards']; }
    if (has('/monthly-dpr', '/apr')) { return ['Workspace', 'Productivity']; }
    if (has('/my-task', '/my-logged-hours', '/log-analytics', '/dpr-approval')) { return ['Workspace', 'DPR']; }
    if (has('/leave-approval', '/leave-inbox', '/ot-approvals')) { return ['Services', 'Approvals']; }
    if (has('/past-reports', '/apr-past-reports', '/leave-report', '/form-requests')) { return ['Services', 'Past Reports']; }
    if (has('/exit-form', '/rejoining-form', '/byod-form', '/leave-application', '/ot-request')) { return ['Services', 'Form Services']; }
    if (has('/employee-directory')) { return ['Services', 'People']; }
    if (has('/punch-details')) { return ['Services', 'Attendance']; }
    if (has('/notice-management', '/hod-master', '/employee-master', '/dpr-hours-exception')) { return ['Admin', 'System Master']; }
    if (has('/profile')) { return ['Account']; }
    if (has('/qaqc-weekly')) { return ['Workspace', 'QA/QC']; }
    // menu-master pages: the group they sit under in the sidebar
    for (const m of this.menuTree || []) {
      const hit = (m.children || []).some((c: any) => c.menuUrl && !this.isExternalMenu(c) && r.includes(c.menuUrl));
      if (hit) { return ['Workspace', this.formatMenuName(m.menuName)]; }
      if (!m.children?.length && m.menuUrl && r.includes(m.menuUrl)) { return [/DASHBOARD/i.test(m.menuName || '') ? 'Overview' : 'Workspace']; }
    }
    return ['Workspace'];
  }

  // ── Logo block height = header height ────────────────────────────────────
  // The header grows with its content (title, subtitle, welcome line); the logo
  // block was a fixed 100 px, so the two dividing lines never met. Measure the
  // header and publish it as --hdr-h on the layout root for the CSS to use.
  private hostEl = inject(ElementRef<HTMLElement>);
  private hdrObserver?: ResizeObserver;

  ngAfterViewInit(): void {
    const root = this.hostEl.nativeElement as HTMLElement;
    this.initNavSpotlight(root);
    const header = root.querySelector('.header') as HTMLElement | null;
    const box = root.querySelector('.layout-container') as HTMLElement | null;
    if (!header || !box || typeof ResizeObserver === 'undefined') { return; }
    const sync = () => box.style.setProperty('--hdr-h', Math.round(header.getBoundingClientRect().height) + 'px');
    this.hdrObserver = new ResizeObserver(sync);
    this.hdrObserver.observe(header);
    sync();
  }

  // ── Sidebar spotlight: a soft light follows the pointer over the menu ────
  // Runs outside Angular (no change detection per mouse move); only sets two
  // CSS variables that .snav::before reads (layout-theme-engine.css).
  private zone = inject(NgZone);
  private navSpotOff?: () => void;

  private initNavSpotlight(root: HTMLElement): void {
    const nav = root.querySelector('.sidebar .snav') as HTMLElement | null;
    const box = root.querySelector('.layout-container') as HTMLElement | null;
    if (!nav) { return; }
    const ITEMS = '.sn-item, .sn-leaf';
    const motionOn = () => !!box && box.classList.contains('th-motion');
    this.zone.runOutsideAngular(() => {
      let frame = 0;
      let hovered: HTMLElement | null = null;

      // gliding highlight: one pill (.snav::after) slides to the hovered row
      const place = (el: HTMLElement) => {
        const r = nav.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        nav.style.setProperty('--hl-y', `${b.top - r.top}px`);
        nav.style.setProperty('--hl-x', `${b.left - r.left}px`);
        nav.style.setProperty('--hl-w', `${b.width}px`);
        nav.style.setProperty('--hl-h', `${b.height}px`);
        nav.style.setProperty('--hl-r', el.classList.contains('sn-leaf') ? '10px' : '12px');
      };
      const move = (e: PointerEvent) => {
        if (frame) { return; }
        frame = requestAnimationFrame(() => {
          frame = 0;
          const r = nav.getBoundingClientRect();
          nav.style.setProperty('--mx', `${e.clientX - r.left}px`);
          nav.style.setProperty('--my', `${e.clientY - r.top}px`);
          if (e.pointerType !== 'mouse') { return; }
          const el = (e.target as Element | null)?.closest?.(ITEMS) as HTMLElement | null;
          if (!el || !nav.contains(el)) { return; }
          if (!nav.classList.contains('sn-hl-on')) {
            nav.classList.add('sn-hl-jump');      // first placement: appear in place, no slide
            place(el);
            void nav.offsetWidth;
            nav.classList.remove('sn-hl-jump');
            nav.classList.add('sn-hl-on');
          } else if (el !== hovered) {
            place(el);
          }
          hovered = el;
        });
      };
      const enter = () => nav.classList.add('sn-lit');
      const leave = () => {
        nav.classList.remove('sn-lit', 'sn-hl-on');
        hovered = null;
      };

      // click ripple (inline styles: nodes made here carry no Angular style scope)
      const down = (e: PointerEvent) => {
        if (!motionOn()) { return; }
        const el = (e.target as Element | null)?.closest?.(ITEMS) as HTMLElement | null;
        if (!el || !nav.contains(el)) { return; }
        const b = el.getBoundingClientRect();
        const size = Math.max(b.width, b.height) * 2.2;
        const ink = box!.classList.contains('th-ink-dark') ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.3)';
        const clip = document.createElement('span');
        clip.setAttribute('aria-hidden', 'true');
        clip.style.cssText = 'position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none;';
        const dot = document.createElement('span');
        dot.style.cssText = `position:absolute;left:${e.clientX - b.left - size / 2}px;top:${e.clientY - b.top - size / 2}px;`
          + `width:${size}px;height:${size}px;border-radius:50%;background:radial-gradient(circle, ${ink} 0, ${ink} 45%, transparent 70%);`;
        clip.appendChild(dot);
        el.prepend(clip);
        const done = () => clip.remove();
        if (typeof dot.animate === 'function') {
          const a = dot.animate(
            [{ transform: 'scale(0)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }],
            { duration: 700, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
          a.onfinish = done;
          a.oncancel = done;
        } else {
          setTimeout(done, 700);
        }
      };

      nav.addEventListener('pointermove', move, { passive: true });
      nav.addEventListener('pointerenter', enter);
      nav.addEventListener('pointerleave', leave);
      nav.addEventListener('pointerdown', down, { passive: true });
      this.navSpotOff = () => {
        nav.removeEventListener('pointermove', move);
        nav.removeEventListener('pointerenter', enter);
        nav.removeEventListener('pointerleave', leave);
        nav.removeEventListener('pointerdown', down);
        if (frame) { cancelAnimationFrame(frame); }
      };
    });
  }

  userProfile = {
    name: this.userSession.employeeName || '',
    role: this.userSession.designation || '',
    avatar: AvatarUtil.processProfileImage(
      this.userSession.profileImageBase64
    )
  };

  constructor(
    private router: Router, 
    private themeService: Theme, 
    private api: Api,
    private authService: AuthService,
    private noticePopupService: NoticePopupService
  ) {
    // Subscribe to theme changes
    this.themeService.isDarkMode$.subscribe(isDark => {
      this.isDarkMode = isDark;
    });

    // Subscribe to session changes
    this.authService.session$.subscribe(session => {
      if (!session) {
        console.log('Session cleared - user will be redirected');
      }
    });
  }

  ngOnInit() {
    // Language switch hidden → always English (nobody can be left stuck in Arabic)
    if (!this.showLangToggle) { this.i18n.setLang('en'); }
    // Check if user is logged in
    if (!this.authService.isLoggedIn()) {
      this.authService.logout('unauthorized');
      return;
    }

    // Each user keeps their own theme, custom themes and motion choice
    this.themeService.bindUser(this.userSession?.empId ?? this.userSession?.employeeId ?? this.userSession?.userId);

    // Initialize current route immediately
    this.currentRoute = this.router.url;
    
    // Check for DPR-only mode first
    this.checkDPROnlyMode();
    
    // Also check again after a short delay to ensure everything is loaded
    setTimeout(() => {
      this.checkDPROnlyMode();
    }, 100);
    
    // Update menu states based on initial route
    this.updateMenuStatesBasedOnRoute();

    // Initialize sidebar state based on screen size
    this.initializeSidebarState();

    // Load user menus to determine feature access (e.g. Purchase Dashboard)
    this.loadUserMenus();

    // Who may see Approvals → Staff OT Approvals
    this.api.GetOtAccess().subscribe({
      next: (res: any) => { this.otApprover = !!res?.success && (res.data?.isHod === 'Y' || res.data?.isOps === 'Y'); },
      error: () => { this.otApprover = false; }
    });

    // Track route changes for page title
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd)
    ).subscribe((event: NavigationEnd) => {
      this.currentRoute = event.url;
      
      // Check for DPR-only mode on route changes
      this.checkDPROnlyMode();
      
      // Auto-open relevant menus based on current route
      this.updateMenuStatesBasedOnRoute();
      
      // Update activity on route change
      this.authService.updateActivity();
      
      // Force update of page title for MPR routes
      if (this.currentRoute.includes('/monthly-dpr')) {
        // Small delay to ensure MPR component has set session storage
        setTimeout(() => {
          this.currentRoute = event.url;
        }, 100);
      }
      
      // Debug log for DPR-only mode
      console.log('Route changed:', {
        route: this.currentRoute,
        isDPROnlyMode: this.isDPROnlyMode,
        sessionStorage: sessionStorage.getItem('isDPROnlyMode')
      });
    });

    // Listen for MPR month/year updates from the MPR component
    window.addEventListener('mprMonthYearUpdated', this.handleMPRMonthYearUpdate.bind(this));

    // Listen for APR month/year updates from the APR component
    window.addEventListener('aprMonthYearUpdated', this.handleAPRMonthYearUpdate.bind(this));

    // Theme is automatically applied by the service

    // Start polling for notification count every 10 seconds (lightweight)
    this.startNotificationCountPolling();
  }

  // Handler for MPR month/year updates
  private handleMPRMonthYearUpdate(event: any): void {
    // The title will automatically update on next change detection cycle
    // We can force it by triggering a micro-task
    Promise.resolve().then(() => {
      // This will trigger change detection
      this.currentRoute = this.router.url;
    });
  }

  // Handler for APR month/year updates
  private handleAPRMonthYearUpdate(event: any): void {
    Promise.resolve().then(() => {
      this.currentRoute = this.router.url;
    });
  }

  private initializeSidebarState() {
    // Collapse sidebar on mobile by default, keep expanded on desktop
    if (window.innerWidth <= 768) {
      this.sidebarCollapsed = true;
    } else {
      this.sidebarCollapsed = false;
    }
  }

  @HostListener('window:resize', ['$event'])
  onResize(event: any) {
    // Auto-collapse sidebar on mobile, but don't auto-expand on desktop
    if (event.target.innerWidth <= 768) {
      this.sidebarCollapsed = true;
    }
    // On desktop, keep the user's preference (don't force expand)
  }

  ngOnDestroy() {
    this.hdrObserver?.disconnect();
    this.navSpotOff?.();
    // Clean up the polling interval
    if (this.notificationCountInterval) {
      clearInterval(this.notificationCountInterval);
    }
    
    // Clean up event listener
    window.removeEventListener('mprMonthYearUpdated', this.handleMPRMonthYearUpdate.bind(this));
    window.removeEventListener('aprMonthYearUpdated', this.handleAPRMonthYearUpdate.bind(this));
    
    // Clear DPR-only mode from sessionStorage when component is destroyed
    // (but only if we're not navigating to another DPR route)
    const isDPRRoute = window.location.pathname.includes('/my-task') ||
                       window.location.pathname.includes('/my-logged-hours') ||
                       window.location.pathname.includes('/log-analytics') ||
                       window.location.pathname.includes('/dpr-approval');
    
    if (!isDPRRoute) {
      sessionStorage.removeItem('isDPROnlyMode');
    }
  }

  getPageTitle(): string {
    // Handle APR past reports BEFORE the generic /apr check
    if (this.currentRoute.includes('/apr-past-reports')) {
      return this.getAPRPastReportsTitle();
    }

    // Handle MPR routes with dynamic IDs (e.g., /monthly-dpr/123)
    if (this.currentRoute.includes('/monthly-dpr')) {
      return this.getMPRTitle();
    }

    // Handle APR routes with dynamic IDs (e.g., /apr/123)
    if (this.currentRoute.includes('/apr')) {
      return this.getAPRTitle();
    }

    // Handle Past Reports with role-based title
    if (this.currentRoute.includes('/past-reports')) {
      return this.getPastReportsTitle();
    }

    const routeTitles: { [key: string]: string } = {
      '/dashboard': 'Dashboard',
      '/employee-dashboard': 'Employee Analytics',
      '/dpr-employee-dashboard': 'Employee Analytics',
      '/dpr-hod-dashboard': 'HOD DPR Dashboard',
      '/hod-dashboard': 'HOD Dashboard',
      '/ced-dashboard': 'APR Dashboard',
      '/ced-dashboard-old': 'CED Dashboard (Old)',
      '/ced-dashboard-new': 'APR Dashboard',
      '/ced-dpr-analytics': 'DPR Dashboard',
      '/profile': 'My Profile',
      '/leave-approval': 'Form Approvals',
      '/ot-approvals': 'Staff OT Approvals',
      '/form-requests': 'Form Requests',
      '/supplier-payment-forecast': 'Supplier Payment Forecast',
      '/supplier-overdue-aging': 'Supplier Overdue Aging',
      '/dpr-approval': 'DPR Approval Management',
      '/chat': 'Internal Communications',
      '/my-task': 'My Task Management',
      '/my-logged-hours': 'Log History',
      '/log-analytics': 'Log Analytics',
      '/notice-management': 'Communication Master',
      '/hod-master': 'HOD Master',
      '/employee-master': 'Employee Master',
      '/dpr-hours-exception': 'DPR Hours Exceptions',
      '/rejoining-form': 'Rejoining Form',
      '/exit-form': 'Exit Form',
      '/byod-form': 'BYOD Form',
      '/ot-request': 'Staff OT Request',
      '/leave-application': 'Leave Application',
      '/leave-inbox': 'Leave Approvals',
      '/menu-management': 'Menu Management',
      '/qaqc-access': 'QA/QC Project Access',
      '/hod-dash-access': 'HOD Dashboard Access',
      '/leave-report': 'Leave Application Report',
      '/employee-directory': 'Employee Directory',
      '/punch-details': 'Punch Details',
      '/purchase-dashboard': 'Purchase Dashboard',
      '/wir-reports': 'WIR Reports',
      '/qtbt-reports': 'QTBT Reports',
      '/ncr-reports': 'NCR Issued',
      '/ncr-respond-reports': 'NCR Disposition and Acceptance',
      '/ncr-closure-reports': 'NCR Request and Closure',
      '/sor-reports': 'SOR Reports',
      '/qaqc-weekly': 'QA/QC'
    };

    // Strip query params and fragments before lookup
    const cleanRoute = this.currentRoute.split('?')[0].split('#')[0];
    return routeTitles[cleanRoute] || 'Dashboard';
  }

  /** Page title in the current language. "Monthly Performance Review - Sep 2026" keeps its
   *  month suffix as stored; only the fixed part before " - " is translated. */
  pageTitleT(): string {
    const t = this.getPageTitle();
    const i = t.indexOf(' - ');
    return i > 0 ? this.i18n.t(t.slice(0, i)) + ' - ' + t.slice(i + 3) : this.i18n.t(t);
  }

  getMPRTitle(): string {
    // Get month and year from session storage if available
    const monthYear = sessionStorage.getItem('currentMPRMonthYear');
    if (monthYear) {
      return `Monthly Performance Review - ${monthYear}`;
    }
    return 'Monthly Performance Review';
  }

  getAPRTitle(): string {
    const monthYear = sessionStorage.getItem('currentAPRMonthYear');
    if (monthYear) {
      return `Annual Performance Review - ${monthYear}`;
    }
    return 'Annual Performance Review';
  }

  getAPRPastReportsTitle(): string {
    const code = (this.userSession?.isHOD || '').toString().toUpperCase();
    switch (code) {
      case 'E': return 'My APR Reports';
      case 'H': return 'Team APR Reports';
      case 'C': return 'All APR Reports';
      default: return 'APR Past Reports';
    }
  }

  getPastReportsTitle(): string {
    // Get role-based title for Past Reports
    const code = (this.userSession?.isHOD || '').toString().toUpperCase();
    switch (code) {
      case 'E': return 'My Reports';
      case 'H': return 'Team Reports';
      case 'C': return 'All Reports';
      default: return 'Past Reports';
    }
  }

  isDashboardRoute(): boolean {
    return this.currentRoute === '/employee-dashboard' ||
           this.currentRoute === '/hod-dashboard' ||
           this.currentRoute === '/ced-dashboard' ||
           this.currentRoute === '/ced-dashboard-new' ||
           this.currentRoute === '/ced-dpr-analytics';
  }

  getPageSubtitle(): string {
    if (this.currentRoute === '/ced-dashboard' || this.currentRoute === '/ced-dashboard-new') {
      return '';
    }
    
    // Add subtitle for Past Reports based on role
    if (this.currentRoute.includes('/past-reports')) {
      const code = (this.userSession?.isHOD || '').toString().toUpperCase();
      switch (code) {
        case 'E': return 'View your monthly performance reports';
        case 'H': return 'View and manage your team\'s performance reports';
        case 'C': return 'View all employee performance reports across the organization';
        default: return '';
      }
    }
    
    return '';
  }

  get currentTheme(): ThemeName { return this.themeService.currentTheme; }
  /** dark-theme / ocean-theme / … / th-custom / th-motion — from the theme engine. */
  get themeClasses(): string[] { return this.themeService.layoutClasses; }

  toggleThemePicker(event?: Event): void {
    event?.stopPropagation();
    this.showThemePicker = !this.showThemePicker;
    this.showNotifications = false;
    this.showProfile = false;
  }

  setTheme(name: ThemeName, event?: MouseEvent): void {
    event?.stopPropagation();
    this.themeService.setTheme(name, event ? { x: event.clientX, y: event.clientY } : undefined);
    this.showThemePicker = false;
  }

  toggleTheme() {
    this.themeService.toggleTheme();
  }

  toggleNotifications() {
    this.showNotifications = !this.showNotifications;
    this.showProfile = false;

    // Load full notifications every time when dropdown is opened to ensure fresh data
    if (this.showNotifications) {
      this.loadFullNotifications();
    }

    // Reset new notification flag when opening
    if (this.showNotifications) {
      this.hasNewNotifications = false;
    }
  }

  toggleProfile() {
    this.showProfile = !this.showProfile;
    this.showNotifications = false;
  }

  toggleSidebar() {
    this.sidebarCollapsed = !this.sidebarCollapsed;
  }

  closeSidebarOnMobile() {
    // Close sidebar on mobile when menu item is clicked
    if (window.innerWidth <= 768) {
      this.sidebarCollapsed = true;
    }
  }

  /** Handle menu item click - internal routing vs external URL */
  handleMenuClick(menu: any, event?: Event): void {
    console.log('Menu click handler called:', { 
      menuName: menu.menuName, 
      menuUrl: menu.menuUrl, 
      isExternal: menu.isExternal 
    });
    
    // Always prevent default to avoid any unwanted navigation
    if (event) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    }
    
    this.closeSidebarOnMobile();
    
    if (this.isExternalMenu(menu)) {
      // External link → the backend mints an AES token (emp from session +
      // mode/admin/exp from this menu's canEdit/isAdmin/duration) and returns the
      // tokenized URL. The AES key stays server-side, so permissions can't be forged.
      this.openExternalMenu(menu);

    } else if (menu.menuUrl) {
      // Internal routing. Translate a legacy component code first — without
      // this, 'app-wir-report' becomes '/app-wir-report', which is not a route.
      let route = this.LEGACY_MENU_ROUTES[(menu.menuUrl || '').trim().toLowerCase()]
                  || menu.menuUrl;
      if (!route.startsWith('/')) {
        route = `/${route}`;
      }
      console.log('Navigating to internal route:', route);
      this.router.navigate([route]);
    }
  }

  /**
   * Is this menu really an outside site?
   *
   * IS_EXTERNAL in the menu master says what it INTENDS, but the URL says what
   * is actually possible. A link with no scheme — '/supplier-payment-forecast',
   * 'app-wir-report' — is a route inside this app, and sending it through the
   * external launcher opens a blank tab pointed at a tokenised URL that does
   * not exist. So both have to agree before we treat it as external.
   *
   * This makes the sidebar tolerant of a menu row flagged 'Y' by mistake, which
   * is otherwise invisible until someone clicks it and lands on a broken page.
   */
  /**
   * Menu rows that store a COMPONENT CODE instead of a route.
   *
   * These predate the menu master holding real paths ("app-wir-report" is not
   * a route; "/wir-reports" is). They used to work only because each had a
   * hard-coded link in this sidebar. Now that they come through the tree, the
   * code has to be translated or the click lands on a dead route.
   *
   * Better fixed in the data - UPDATE TM_MENU_MASTER SET MENU_URL = '/wir-reports'
   * - and then this entry can go.
   */
  private readonly LEGACY_MENU_ROUTES: { [code: string]: string } = {
    'app-wir-report': '/wir-reports',
    'app-purchase-dashboard': '/purchase-dashboard'
  };

  isExternalMenu(menu: any): boolean {
    if ((menu?.isExternal ?? '').toString().trim().toUpperCase() !== 'Y') { return false; }
    const url = (menu?.menuUrl || '').toString().trim().toLowerCase();
    return url.startsWith('http://') || url.startsWith('https://');
  }

  /**
   * Open an EXTERNAL menu link with a server-minted authentication token.
   * A blank tab is opened synchronously (so the browser's popup blocker allows it),
   * then pointed at the tokenized URL once the backend responds. Falls back to the
   * raw URL if the token endpoint is unavailable, so the link never fully breaks.
   */
  private openExternalMenu(menu: any): void {
    const sessionUserId = (this.userSession?.empId
      ?? this.userSession?.employeeId
      ?? this.userSession?.userId
      ?? '').toString().trim();

    // raw fallback URL (protocol-normalised)
    let rawUrl = (menu.menuUrl || '').trim();
    if (rawUrl && !rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
      rawUrl = `https://${rawUrl}`;
    }

    // open the tab now, within the click gesture, to avoid popup blocking
    const tab = window.open('', '_blank');

    // no session user or no menu id → just open the plain link
    if (!sessionUserId || !menu.menuId) {
      if (tab) { tab.location.href = rawUrl; } else { window.open(rawUrl, '_blank', 'noopener'); }
      return;
    }

    this.api.getExternalLaunchUrl(sessionUserId, menu.menuId).subscribe({
      next: (res: any) => {
        const url = (res?.data?.url || res?.Data?.url || rawUrl);
        if (tab) { tab.location.href = url; }
        else { window.open(url, '_blank', 'noopener'); }
      },
      error: (err: any) => {
        console.error('External launch token failed, opening raw URL:', err);
        if (tab) { tab.location.href = rawUrl; }
        else { window.open(rawUrl, '_blank', 'noopener'); }
      }
    });
  }

  /**
   * Format a menu name from the menu master to proper case.
   *
   * The master stores some names shouting (FINANCE, PURCHASE-DASHBOARD) and
   * others already cased (PMC Module), so the sidebar used to mix the two.
   * This normalises them.
   *
   * The acronym list below is NOT optional padding: title-casing alone turns
   * QAQC into "Qaqc", PMC into "Pmc" and WIR into "Wir". Every acronym that
   * appears in TM_MENU_MASTER has to be listed here, so add to it when a new
   * menu is created rather than letting the sidebar mangle it.
   */
  formatMenuName(menuName: string): string {
    if (!menuName) return '';

    return menuName
      .toLowerCase()
      .replace(/-/g, ' ')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, char => char.toUpperCase())
      .replace(/\bDashboard\b/gi, 'Dashboard')
      .replace(/\bCad\b/gi, 'CAD')
      .replace(/\bApi\b/gi, 'API')
      .replace(/\bHr\b/gi, 'HR')
      .replace(/\bIt\b/gi, 'IT')
      .replace(/\bUi\b/gi, 'UI')
      .replace(/\bDpr\b/gi, 'DPR')
      .replace(/\bMpr\b/gi, 'MPR')
      .replace(/\bApr\b/gi, 'APR')
      // In TM_MENU_MASTER today: QAQC (124), PMC Module (41), WIR Report (125)
      .replace(/\bQaqc\b/gi, 'QA/QC')
      .replace(/\bQa\/Qc\b/gi, 'QA/QC')   // the menu master may store it as "QA/QC", which the capitalising above turns into "Qa/Qc"
      .replace(/\bPmc\b/gi, 'PMC')
      .replace(/\bWir\b/gi, 'WIR')
      .replace(/\bMir\b/gi, 'MIR')
      .replace(/\bQtbt\b/gi, 'QTBT')
      .replace(/\bNcr\b/gi, 'NCR')
      .replace(/\bSor\b/gi, 'SOR')
      // The master row is still named "Site Observation/Audit Reports"; the sidebar shows it like its siblings (WIR Report, MIR Report ...)
      .replace(/^Site Observation\s*\/\s*Audit Reports?$/i, 'SOR Report')
      // Not in the master yet, but used elsewhere in the portal
      .replace(/\bByod\b/gi, 'BYOD')
      .replace(/\bHod\b/gi, 'HOD')
      .replace(/\bCed\b/gi, 'CED')
      .replace(/\bLpo\b/gi, 'LPO')
      .replace(/\bGrn\b/gi, 'GRN');
  }

  // markAllAsRead() {
  //   this.notificationCount = 0;
  //   this.hasNewNotifications = false;
  //   this.showNotifications = false;
  // }


  markAllAsRead() {
    const userId = this.userSession?.empId || this.userSession?.employeeId;
    if (!userId) {
      console.error('User ID not found');
      return;
    }

    const request: any = {
      notificationId: 0, // 0 for all notifications
      userId: userId.toString(),
      actionType: 'A' // 'A' flag for All mark as read
    };

    this.api.markNotificationAsRead(request).subscribe({
      next: (response) => {
        if (response.success) {
          this.notificationCount = 0;
          this.hasNewNotifications = false;

          // Update all notifications to read status
          this.notifications.forEach((notification: any) => {
            notification.isRead = true;
          });

          console.log('All notifications marked as read');

          // Optionally close the dropdown after marking all as read
          // this.showNotifications = false;
        }
      },
      error: (error) => {
        console.error('Error marking notifications as read:', error);
      }
    });
  }


  toggleExitFormMenu() {
    this.isExitFormMenuOpen = !this.isExitFormMenuOpen;
  }

  isExitFormRouteActive(): boolean {
    return this.currentRoute.includes('/exit-form');
  }

  toggleProductivityMenu() {
    this.isProductivityMenuOpen = !this.isProductivityMenuOpen;
  }

  isProductivityRouteActive(): boolean {
    return this.isMPRRouteActive() || this.isAPRRouteActive();
  }

  toggleFormServicesMenu() {
    this.isFormServicesMenuOpen = !this.isFormServicesMenuOpen;
  }

  isFormServicesRouteActive(): boolean {
    return this.currentRoute.includes('/exit-form') || this.currentRoute.includes('/rejoining-form') || this.currentRoute.includes('/byod-form') || this.currentRoute.includes('/leave-application') || this.currentRoute.includes('/ot-request');
  }

  toggleMPRMenu() {
    this.isMPRMenuOpen = !this.isMPRMenuOpen;
  }

  isMPRRouteActive(): boolean {
    return this.currentRoute.includes('/monthly-dpr');
  }

  toggleAPRMenu() {
    this.isAPRMenuOpen = !this.isAPRMenuOpen;
  }

  isAPRRouteActive(): boolean {
    // '/apr-past-reports' also contains '/apr' — it belongs to Past Reports, not Productivity
    return this.currentRoute.includes('/apr') && !this.currentRoute.includes('/apr-past-reports');
  }

  toggleDPRMenu() {
    this.isDPRMenuOpen = !this.isDPRMenuOpen;
  }

  // New method to open DPR in new tab
  openDPRInNewTab() {
    // Set a flag in localStorage that the new tab can read
    localStorage.setItem('dprOnlyMode', 'true');
    localStorage.setItem('dprModeTimestamp', Date.now().toString());
    
    // Get the base href from the document
    const baseElement = document.querySelector('base');
    const baseHref = baseElement ? baseElement.getAttribute('href') || '/' : '/';
    
    // Construct the full URL with base path
    const dprUrl = `${window.location.origin}${baseHref}my-task?dprMode=true`;
    
    // Open My Task page in new tab with URL parameter for immediate detection
    window.open(dprUrl, '_blank');
  }

  isDPRRouteActive(): boolean {
    return this.currentRoute.includes('/my-task') ||
           this.currentRoute.includes('/my-logged-hours') ||
           this.currentRoute.includes('/log-analytics') ||
           this.currentRoute.includes('/dpr');
  }

  toggleApprovalsMenu() {
    this.isApprovalsMenuOpen = !this.isApprovalsMenuOpen;
  }

  isApprovalsRouteActive(): boolean {
    return this.currentRoute.includes('/leave-approval') || 
           this.currentRoute.includes('/dpr-approval') || 
           this.currentRoute.includes('/approvals') ||
           this.currentRoute.includes('/leave-inbox') ||
           this.currentRoute.includes('/ot-approvals');
  }

  togglePastReportsMenu() {
    this.isPastReportsMenuOpen = !this.isPastReportsMenuOpen;
  }

  isPastReportsRouteActive(): boolean {
    return this.currentRoute.includes('/past-reports') ||
           this.currentRoute.includes('/apr-past-reports') ||
           this.currentRoute.includes('/leave-report') ||
           this.currentRoute.includes('/form-requests');
  }

  toggleSystemMasterMenu() {
    this.isSystemMasterMenuOpen = !this.isSystemMasterMenuOpen;
  }

  isSystemMasterRouteActive(): boolean {
    return this.currentRoute.includes('/notice-management') || this.currentRoute.includes('/hod-master') || this.currentRoute.includes('/employee-master')
        || this.currentRoute.includes('/dpr-hours-exception');
  }

  // Update menu states based on current route
  updateMenuStatesBasedOnRoute(): void {
    // Auto-open Productivity menu if on MPR or APR related routes
    if (this.isProductivityRouteActive()) {
      this.isProductivityMenuOpen = true;
    }

    // Auto-open MPR menu if on MPR-related routes
    if (this.isMPRRouteActive()) {
      this.isMPRMenuOpen = true;
    }

    // Auto-open APR menu if on APR-related routes
    if (this.isAPRRouteActive()) {
      this.isAPRMenuOpen = true;
    }

    // Auto-open DPR menu if on DPR-related routes
    if (this.isDPRRouteActive()) {
      this.isDPRMenuOpen = true;
    }

    // Auto-open Form Services menu if on form-related routes
    if (this.isFormServicesRouteActive()) {
      this.isFormServicesMenuOpen = true;
    }
    
    // Auto-open Exit Form menu if on exit form routes
    if (this.isExitFormRouteActive()) {
      this.isExitFormMenuOpen = true;
    }
    
    // Auto-open Approvals menu if on approval routes
    if (this.isApprovalsRouteActive()) {
      this.isApprovalsMenuOpen = true;
    }

    // Auto-open Past Reports menu on MPR / APR past-report routes
    if (this.isPastReportsRouteActive()) {
      this.isPastReportsMenuOpen = true;
    }

    // Auto-open System Master menu if on system master routes
    if (this.isSystemMasterRouteActive()) {
      this.isSystemMasterMenuOpen = true;
    }

  }

  isLoggingOut = false;

  logout() {
    // Prevent multiple logout calls
    if (this.isLoggingOut) {
      return;
    }
    
    this.isLoggingOut = true;
    
    // Use auth service for proper logout
    this.authService.logout('manual');
    
    this.isLoggingOut = false;
  }

  // Method to add new notifications (for testing or real-time updates)
  addNewNotification(notification: any) {
    this.notifications.unshift(notification);
    this.notificationCount++;
    this.hasNewNotifications = true;

    // Auto-reset new notification flag after 5 seconds
    setTimeout(() => {
      this.hasNewNotifications = false;
    }, 5000);
  }

  // Method to simulate urgent notifications (for testing)
  simulateUrgentNotifications() {
    this.notificationCount = 8; // More than 5 triggers urgent animations
    this.hasNewNotifications = true;
  }

  // Keyboard shortcuts for navigation
  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent) {
    // Only trigger if not typing in an input field
    const target = event.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
      return;
    }

    // Navigation shortcuts
    switch (event.key) {
      case '1':
        // Navigate to Dashboard based on role
        this.router.navigate([homeRouteFor(this.userSession)]);
        break;
      case '2':
        // Navigate to MPR Entry
        this.router.navigate(['/monthly-dpr']);
        break;
      case '3':
        // Navigate to Past Reports
        this.router.navigate(['/past-reports']);
        break;
      case '4':
        // Navigate to Profile
        this.router.navigate(['/profile']);
        break;
    }
  }

  // Close dropdowns when clicking outside
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event) {
    const target = event.target as HTMLElement;

    // Check if click is outside notification dropdown
    if (this.showNotifications && !target.closest('.notification-wrapper')) {
      this.showNotifications = false;
    }

    // Check if click is outside profile dropdown
    if (this.showProfile && !target.closest('.profile-wrapper')) {
      this.showProfile = false;
    }

    // Check if click is outside theme picker
    if (this.showThemePicker && !target.closest('.theme-picker-wrapper')) {
      this.showThemePicker = false;
    }

    // Close sidebar on mobile when clicking outside
    if (window.innerWidth <= 768) {
      const sidebar = document.querySelector('.sidebar');
      const menuToggle = document.querySelector('.menu-toggle');
      
      // Check if click is outside sidebar and not on menu toggle
      if (sidebar && !sidebar.contains(target) && menuToggle && !menuToggle.contains(target)) {
        // Close sidebar if it's open
        if (!this.sidebarCollapsed) {
          this.sidebarCollapsed = true;
        }
      }
    }
  }

  // Start polling for notification count — called once on page load only
  startNotificationCountPolling() {
    this.loadNotificationCount();
    // No interval — count is refreshed only on page load/refresh
  }

  // Load only notification count (lightweight API call)
  loadNotificationCount() {
    const userId = this.userSession?.empId || this.userSession?.employeeId;
    if (!userId) {
      console.error('User ID not found');
      return;
    }

    this.api.GetUnreadNotificationCount(userId).subscribe({
      next: (response) => {
        if (response.success) {
          const newCount = response.data || 0;

          // Check if there are new notifications
          if (newCount > this.notificationCount) {
            this.hasNewNotifications = true;
            this.notificationsLoaded = false; // Reset to reload notifications when opened

            // Auto-reset new notification flag after 5 seconds
            setTimeout(() => {
              this.hasNewNotifications = false;
            }, 5000);
          }

          this.notificationCount = newCount;
        }
      },
      error: (error) => {
        console.error('Error loading notification count:', error);
      }
    });
  }

  // Load full notifications (called only when user clicks notification icon)
  loadFullNotifications() {
    const userId = this.userSession?.empId || this.userSession?.employeeId;
    if (!userId) {
      console.error('User ID not found');
      return;
    }

    this.isLoadingNotifications = true;
    this.api.getUserNotifications(userId).subscribe({
      next: (response: any) => {
        this.isLoadingNotifications = false;
        if (response.success && response.data && Array.isArray(response.data)) {
          // Clear existing notifications first
          this.notifications = [];

          // Map notifications with animation delay
          const newNotifications = response.data.map((notification: any) => ({
            id: notification.id,
            icon: this.getNotificationIcon(notification.title),
            message: notification.message,
            time: this.formatNotificationTime(notification.createdAt),
            isRead: notification.isRead,
            link: notification.link,
            isNotice: notification.isNotice,
            noticeID: notification.noticeID
          }));

          // Add notifications one by one with animation delay for better UX
          this.addNotificationsWithAnimation(newNotifications);

          this.notificationsLoaded = true;

          // Update count from actual notifications
          this.notificationCount = newNotifications.filter((n: any) => !n.isRead).length;
        } else {
          console.error('Unexpected API response structure:', response);
          this.notifications = [];
          this.notificationCount = 0;
        }
      },
      error: (error: any) => {
        this.isLoadingNotifications = false;
        console.error('Error loading notifications:', error);
      }
    });
  }

  // Add notifications with animation delay for better user experience
  private addNotificationsWithAnimation(notifications: any[]) {
    notifications.forEach((notification, index) => {
      setTimeout(() => {
        this.notifications.push(notification);
      }, index * 100); // 100ms delay between each notification
    });
  }

  // Refresh notifications manually
  refreshNotifications() {
    this.notificationsLoaded = false;
    this.notifications = [];
    this.loadFullNotifications();

    // Also refresh the count
    this.loadNotificationCount();

    console.log('Notifications refreshed');
  }

  // Navigate to notification link if available
  openNoticeFromNotification(notification: any, event?: Event) {
    if (event) event.stopPropagation();
    this.showNotifications = false;
    const userId = this.userSession?.empId ?? '';
    this.api.getUserNotices(userId, notification.noticeID, 'N').subscribe({
      next: (res: any) => {
        const list: any[] = Array.isArray(res?.data) ? res.data : [];
        if (list.length > 0) {
          this.noticePopupService.showNotice(list[0]);
        }
      },
      error: () => {}
    });
  }

  navigateToNotification(notification: any, event?: Event) {
    if (event) {
      event.stopPropagation();
    }

    // Close dropdown immediately
    this.showNotifications = false;

    // Mark as read first
    if (!notification.isRead) {
      this.markNotificationAsRead(notification.id);
    }

    // Navigate to link if available
    if (notification.link && notification.link !== '#') {
      const link = notification.link;
      const [routePath, queryString] = link.split('?');

      // Parse query parameters
      const queryParams: any = {};
      if (queryString) {
        queryString.split('&').forEach((param: string) => {
          const [key, value] = param.split('=');
          if (key) queryParams[decodeURIComponent(key)] = decodeURIComponent(value ?? '');
        });
      }

      // Check if we are already on the same base route (e.g., /apr/123 → /apr/456).
      // Angular won't re-initialise the component in that case, so we force a full
      // page navigation via window.location to guarantee the new record loads.
      const currentBase = this.router.url.split('?')[0].split('#')[0];
      const targetBase  = routePath.split('#')[0];

      if (currentBase === targetBase) {
        // Same route — force a hard navigation so the component re-initialises.
        // Build the URL using the current origin + Angular base href + target path.
        const baseEl = document.querySelector('base');
        const baseHref = (baseEl?.getAttribute('href') || '/').replace(/\/$/, '');
        const queryStr = queryString ? `?${queryString}` : '';
        window.location.href = `${window.location.origin}${baseHref}${routePath}${queryStr}`;
      } else {
        // Different route — use Angular router normally
        if (queryString) {
          this.router.navigate([routePath], { queryParams });
        } else {
          this.router.navigate([routePath]);
        }
      }
    }
  }

  // TrackBy function for better performance with ngFor
  trackNotificationById(_index: number, notification: any): number {
    return notification.id;
  }

  // Mark single notification as read
  markNotificationAsRead(notificationId: number, event?: Event) {
    // Prevent event bubbling if called from click event
    if (event) {
      event.stopPropagation();
    }

    const userId = this.userSession?.empId || this.userSession?.employeeId;
    if (!userId) {
      console.error('User ID not found');
      return;
    }

    const request: any = {
      notificationId: notificationId,
      userId: userId.toString(),
      actionType: 'S' // 'S' flag for Single notification mark as read
    };

    this.api.markNotificationAsRead(request).subscribe({
      next: (response) => {
        if (response.success) {
          // Update the notification in the local array
          const notification = this.notifications.find((n: any) => n.id === notificationId);
          if (notification) {
            notification.isRead = true;
            // Update the count locally
            this.notificationCount = this.notifications.filter((n: any) => !n.isRead).length;
          }

          console.log('Notification marked as read');
        }
      },
      error: (error) => {
        console.error('Error marking notification as read:', error);
      }
    });
  }

  // Clear/Delete single notification
  clearNotification(notificationId: number, event?: Event) {
    // Prevent event bubbling if called from click event
    if (event) {
      event.stopPropagation();
    }

    const userId = this.userSession?.empId || this.userSession?.employeeId;
    if (!userId) {
      console.error('User ID not found');
      return;
    }

    const request: any = {
      notificationId: notificationId,
      userId: userId.toString(),
      actionType: 'S' // 'S' flag for Single notification delete
    };

    this.api.deleteNotification(request).subscribe({
      next: (response) => {
        if (response.success) {
          // Remove notification from local array
          const index = this.notifications.findIndex((n: any) => n.id === notificationId);
          if (index > -1) {
            const wasUnread = !this.notifications[index].isRead;
            this.notifications.splice(index, 1);

            // Update count if it was unread
            if (wasUnread) {
              this.notificationCount = Math.max(0, this.notificationCount - 1);
            }
          }

          console.log('Notification deleted');
        }
      },
      error: (error) => {
        console.error('Error deleting notification:', error);
      }
    });
  }

  // Clear all notifications
  clearAllNotifications() {
    const userId = this.userSession?.empId || this.userSession?.employeeId;
    if (!userId) {
      console.error('User ID not found');
      return;
    }

    const request: any = {
      notificationId: 0, // 0 for all notifications
      userId: userId.toString(),
      actionType: 'A' // 'A' flag for All notifications delete
    };

    this.api.deleteNotification(request).subscribe({
      next: (response) => {
        if (response.success) {
          this.notifications = [];
          this.notificationCount = 0;
          this.hasNewNotifications = false;
          this.notificationsLoaded = false;

          console.log('All notifications cleared');
        }
      },
      error: (error) => {
        console.error('Error clearing all notifications:', error);
      }
    });
  }

  // Helper method to get appropriate icon based on notification type
  private getNotificationIcon(title: string): string {
    const titleLower = (title ?? '').toLowerCase();

    if (titleLower.includes('approved') || titleLower.includes('success')) {
      return 'fas fa-check-circle text-success';
    } else if (titleLower.includes('pending') || titleLower.includes('warning')) {
      return 'fas fa-exclamation-triangle text-warning';
    } else if (titleLower.includes('rejected') || titleLower.includes('error')) {
      return 'fas fa-times-circle text-danger';
    } else {
      return 'fas fa-info-circle text-info';
    }
  }

  // Helper method to format notification time
  private formatNotificationTime(createdAt: string): string {
    const now = new Date();
    const notificationDate = new Date(createdAt);
    const diffInMinutes = Math.floor((now.getTime() - notificationDate.getTime()) / (1000 * 60));

    if (diffInMinutes < 1) {
      return 'Just now';
    } else if (diffInMinutes < 60) {
      return `${diffInMinutes} minute${diffInMinutes > 1 ? 's' : ''} ago`;
    } else if (diffInMinutes < 1440) {
      const hours = Math.floor(diffInMinutes / 60);
      return `${hours} hour${hours > 1 ? 's' : ''} ago`;
    } else {
      const days = Math.floor(diffInMinutes / 1440);
      return `${days} day${days > 1 ? 's' : ''} ago`;
    }
  }

  // Handle avatar image errors
  onAvatarError(event: Event): void {
    AvatarUtil.handleImageError(event);
  }

  // Navigate to DPR route while maintaining DPR-only mode
  navigateDPRRoute(route: string): void {
    // Ensure DPR-only mode persists
    sessionStorage.setItem('isDPROnlyMode', 'true');
    
    // Close sidebar on mobile
    this.closeSidebarOnMobile();
    
    // Navigate to the route
    this.router.navigate([route]);
  }

  // Check if we're in DPR-only mode - improved detection with URL parameters
  private checkDPROnlyMode(): void {
    // Check if we're on a DPR-related route (clean the route first)
    const cleanRoute = this.currentRoute.split('?')[0].split('#')[0];
    const isDPRRoute = cleanRoute === '/my-task' ||
                       cleanRoute === '/my-logged-hours' ||
                       cleanRoute === '/log-analytics' ||
                       cleanRoute === '/dpr-approval';
    
    if (isDPRRoute) {
      // First check URL parameters for DPR mode
      const urlParams = new URLSearchParams(window.location.search);
      const dprModeFromURL = urlParams.get('dprMode');
      
      if (dprModeFromURL === 'true') {
        this.isDPROnlyMode = true;
        sessionStorage.setItem('isDPROnlyMode', 'true');
        // Clean up URL parameter
        const url = new URL(window.location.href);
        url.searchParams.delete('dprMode');
        window.history.replaceState({}, '', url.toString());
      }
      // Check localStorage for DPR mode flag
      else {
        const dprFlag = localStorage.getItem('dprOnlyMode');
        const timestamp = localStorage.getItem('dprModeTimestamp');
        
        if (dprFlag === 'true' && timestamp) {
          // Check if the flag is recent (within last 30 seconds)
          const isRecent = (Date.now() - parseInt(timestamp)) < 30000;
          
          if (isRecent) {
            this.isDPROnlyMode = true;
            // Move to sessionStorage for this session
            sessionStorage.setItem('isDPROnlyMode', 'true');
            // Clear localStorage flags
            localStorage.removeItem('dprOnlyMode');
            localStorage.removeItem('dprModeTimestamp');
          }
        }
        
        // Also check sessionStorage for existing session
        if (sessionStorage.getItem('isDPROnlyMode') === 'true') {
          this.isDPROnlyMode = true;
        }
      }
    } else {
      // If not on a DPR route, clear the DPR-only mode
      this.isDPROnlyMode = false;
      sessionStorage.removeItem('isDPROnlyMode');
    }
    
    // If in DPR-only mode, auto-open DPR menu
    if (this.isDPROnlyMode) {
      this.isDPRMenuOpen = true;
    }
    
    console.log('DPR-only mode check:', {
      isDPRRoute,
      cleanRoute,
      currentRoute: this.currentRoute,
      isDPROnlyMode: this.isDPROnlyMode,
      urlParams: new URLSearchParams(window.location.search).get('dprMode'),
      localStorage: localStorage.getItem('dprOnlyMode'),
      sessionStorage: sessionStorage.getItem('isDPROnlyMode')
    });
  }
}
