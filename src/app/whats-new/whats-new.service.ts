import { Injectable } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject, filter, take } from 'rxjs';
import { TourStep, WHATS_NEW, WhatsNewEntry } from './whats-new.data';
import { isLeaveOtUser } from '../guards/leave-ot-pilot';

const LEAVE_OT_ROUTES = ['leave-application', 'leave-inbox', 'leave-report', 'ot-request', 'ot-approvals'];

/** A running on-page tour. */
export interface ActiveTour { entry: WhatsNewEntry; steps: TourStep[]; }

/**
 * What's New: which announcements this user may see, which they have already
 * seen (per user, in this browser), opening the popup and running the tour.
 * The content itself is in whats-new.data.ts.
 */
@Injectable({ providedIn: 'root' })
export class WhatsNewService {
  /** popup open; the entry to show first (null = the first one) */
  readonly open$ = new BehaviorSubject<{ open: boolean; focusId: string | null }>({ open: false, focusId: null });
  readonly tour$ = new BehaviorSubject<ActiveTour | null>(null);
  /** entries this user may see — set once the menus are known */
  readonly entries$ = new BehaviorSubject<WhatsNewEntry[]>([]);

  private userId = '';
  private menuRoutes: string[] | null = null;
  private autoTried = false;

  constructor(private router: Router) {}

  // ── audience ─────────────────────────────────────────────────────────────
  /** Called by the layout once the user's menus are loaded (or failed: pass []). */
  setUser(userId: string, menuUrls: string[]): void {
    this.userId = (userId || '').toString().trim().toUpperCase();
    this.autoTried = false;   // every login (also logout → login without a page reload) gets its own chance to open
    this.menuRoutes = menuUrls.map(u => this.norm(u)).filter(Boolean);
    const visible = WHATS_NEW
      .filter(e => e.access === 'everyone' || this.hasMenu(e))
      // live pilot: Leave / OT announcements only for the pilot users (guards/leave-ot-pilot.ts)
      .filter(e => isLeaveOtUser() || isLeaveOtUser(this.userId) || !LEAVE_OT_ROUTES.includes(this.norm(e.route)));
    this.entries$.next(visible);
    this.autoOpen();
  }

  private norm(u: string): string { return (u || '').toString().trim().toLowerCase().replace(/^\/+/, '').split(/[?#]/)[0]; }
  private hasMenu(e: WhatsNewEntry): boolean {
    const want = [e.route, ...(e.menuRoutes || [])].map(r => this.norm(r));
    return (this.menuRoutes || []).some(m => want.includes(m));
  }

  // ── seen (per user, this browser) ────────────────────────────────────────
  private get key(): string { return 'whats_new_seen_' + (this.userId || 'anon'); }
  private seenIds(): string[] {
    try { const v = JSON.parse(localStorage.getItem(this.key) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  isSeen(id: string): boolean { return this.seenIds().includes(id); }
  markSeen(ids: string[]): void {
    try { localStorage.setItem(this.key, JSON.stringify(Array.from(new Set([...this.seenIds(), ...ids])))); } catch { /* private mode: shows again next time */ }
    this.entries$.next([...this.entries$.value]);     // refresh the header dot
  }
  get unseen(): WhatsNewEntry[] { return this.entries$.value.filter(e => !this.isSeen(e.id)); }
  /** unseen and still in its "show by itself" window */
  private get dueNow(): WhatsNewEntry[] {
    const today = new Date().toISOString().slice(0, 10);
    return this.unseen.filter(e => !e.showUntil || e.showUntil >= today);
  }

  // ── popup ────────────────────────────────────────────────────────────────
  openPopup(focusId: string | null = null): void { this.open$.next({ open: true, focusId }); }
  closePopup(): void { this.open$.next({ open: false, focusId: null }); }

  /** Once per page load: open by itself when something is due — after any login notice has closed. */
  private autoOpen(): void {
    if (this.autoTried || !this.dueNow.length) { return; }
    this.autoTried = true;
    let waited = 0;
    const tick = () => {
      if (!this.dueNow.length || this.open$.value.open || this.tour$.value) { return; }
      const busy = !!document.querySelector('.notice-overlay, .swal2-container, .cel-scrim');
      if (busy && waited < 180000) { waited += 1500; setTimeout(tick, 1500); return; }
      this.openPopup(this.dueNow[0].id);
    };
    setTimeout(tick, 1500);
  }

  // ── tour ─────────────────────────────────────────────────────────────────
  /** Go to the module, then highlight its parts one by one. */
  startTour(entry: WhatsNewEntry): void {
    this.closePopup();
    if (!entry.tour?.length) { this.router.navigateByUrl(entry.route); return; }
    const begin = () => this.tour$.next({ entry, steps: entry.tour! });
    // exactly the module's page (not e.g. /leave-application?leaveId=… which shows something else)
    const here = this.router.url.split('#')[0] === entry.route;
    if (here) { begin(); return; }
    this.router.events.pipe(filter(ev => ev instanceof NavigationEnd), take(1)).subscribe(() => begin());
    this.router.navigateByUrl(entry.route);
  }
  endTour(): void { this.tour$.next(null); }
}
