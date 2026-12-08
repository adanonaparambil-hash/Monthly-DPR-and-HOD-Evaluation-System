import { Component, HostListener, NgZone, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationStart, Router } from '@angular/router';
import { Subscription, filter } from 'rxjs';
import { TourStep } from './whats-new.data';
import { ActiveTour, WhatsNewService } from './whats-new.service';

interface Box { top: number; left: number; width: number; height: number; }

/**
 * On-page tour: dims the page and highlights one element at a time with a
 * short explanation. A step whose element is not on the page (hidden by the
 * user's data, a renamed class…) is skipped. Leaving the page ends the tour.
 */
@Component({
  selector: 'app-tour',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './tour.component.html',
  styleUrls: ['./tour.component.css']
})
export class TourComponent implements OnInit, OnDestroy {
  tour: ActiveTour | null = null;
  /** steps whose element was found, in order */
  steps: { step: TourStep; el: HTMLElement }[] = [];
  index = 0;
  hole: Box | null = null;
  tip = { top: 0, left: 0, below: true };
  searching = false;

  private subs: Subscription[] = [];
  private raf = 0;
  private gen = 0;

  constructor(private svc: WhatsNewService, private router: Router, private zone: NgZone) {}

  ngOnInit(): void {
    this.subs.push(this.svc.tour$.subscribe(t => { t ? this.begin(t) : this.reset(); }));
    this.subs.push(this.router.events.pipe(filter(e => e instanceof NavigationStart)).subscribe(() => {
      if (this.tour && !this.searching) { this.svc.endTour(); }
    }));
    this.zone.runOutsideAngular(() => document.addEventListener('scroll', this.onScroll, { capture: true, passive: true }));
  }
  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
    cancelAnimationFrame(this.raf);
    document.removeEventListener('scroll', this.onScroll, { capture: true });
  }

  get current(): { step: TourStep; el: HTMLElement } | null { return this.steps[this.index] ?? null; }
  get isLast(): boolean { return this.index >= this.steps.length - 1; }

  /** Wait (up to ~6 s) for the page to render, then keep the steps that are on it. */
  private begin(t: ActiveTour): void {
    const gen = ++this.gen;
    this.tour = t;
    this.steps = [];
    this.index = 0;
    this.hole = null;
    this.searching = true;
    const started = Date.now();
    const look = () => {
      if (gen !== this.gen) { return; }
      const found = t.steps
        .map(step => ({ step, el: document.querySelector(step.selector) as HTMLElement | null }))
        .filter((x): x is { step: TourStep; el: HTMLElement } => !!x.el && this.visible(x.el));
      const waited = Date.now() - started;
      const firstThere = found.length > 0 && found[0].step === t.steps[0];
      // the page is ready when its first step is there; else take what is there after 2.5 s; give up at 6 s
      if (firstThere || (found.length > 0 && waited > 2500) || waited > 6000) {
        this.searching = false;
        if (!found.length) { this.svc.endTour(); return; }
        this.steps = found;
        this.show(0);
        return;
      }
      setTimeout(look, 300);
    };
    setTimeout(look, 300);
  }

  private visible(el: HTMLElement): boolean {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  private reset(): void {
    this.gen++;
    this.tour = null;
    this.steps = [];
    this.hole = null;
    this.searching = false;
  }

  show(i: number): void {
    if (i < 0 || i >= this.steps.length) { return; }
    this.index = i;
    const el = this.steps[i].el;
    if (!el.isConnected) { this.isLast ? this.finish() : this.show(i + 1); return; }
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    this.place();
    setTimeout(() => this.place(), 380);      // after the smooth scroll settles
  }
  next(): void { this.isLast ? this.finish() : this.show(this.index + 1); }
  back(): void { if (this.index > 0) { this.show(this.index - 1); } }
  finish(): void { this.svc.endTour(); }

  /** Position the highlight and the card next to it (below when there is room, else above). */
  private place(): void {
    const c = this.current;
    if (!c) { return; }
    const r = c.el.getBoundingClientRect();
    const pad = 8, vw = window.innerWidth, vh = window.innerHeight;
    const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
    const width = Math.min(vw - left - 4, r.width + pad * 2), height = Math.min(vh - top - 4, r.height + pad * 2);
    this.hole = { top, left, width, height };

    const tipW = Math.min(340, vw - 24), tipH = 190;
    const below = top + height + 12 + tipH < vh || top < tipH + 24;
    let tTop = below ? top + height + 12 : top - tipH - 12;
    tTop = Math.max(12, Math.min(tTop, vh - tipH - 12));
    let tLeft = left + width / 2 - tipW / 2;
    tLeft = Math.max(12, Math.min(tLeft, vw - tipW - 12));
    this.tip = { top: tTop, left: tLeft, below };
  }

  @HostListener('window:resize')
  onMove(): void {
    if (!this.hole) { return; }
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.zone.run(() => this.place()));
  }
  /** any scroll — the window or the page's own scroll container (scroll does not bubble, so capture it) */
  private readonly onScroll = () => this.onMove();

  @HostListener('document:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    if (!this.tour || this.searching) { return; }
    if (ev.key === 'Escape') { this.finish(); }
    else if (ev.key === 'ArrowRight') { this.next(); }
    else if (ev.key === 'ArrowLeft') { this.back(); }
  }
}
