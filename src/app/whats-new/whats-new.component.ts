import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { WhatsNewEntry } from './whats-new.data';
import { WhatsNewService } from './whats-new.service';

/**
 * "What's new" popup: one card per new module (only those the user can open),
 * each with a few tutorial slides, "Open" and "Take the tour".
 * Opens by itself once after login while something is unseen; the header
 * button reopens it. Content: whats-new.data.ts.
 */
@Component({
  selector: 'app-whats-new',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './whats-new.component.html',
  styleUrls: ['./whats-new.component.css']
})
export class WhatsNewComponent implements OnInit, OnDestroy {
  open = false;
  entries: WhatsNewEntry[] = [];
  index = 0;          // which module
  step = 0;           // which slide of it
  private subs: Subscription[] = [];

  constructor(public svc: WhatsNewService, private router: Router) {}

  ngOnInit(): void {
    this.subs.push(this.svc.entries$.subscribe(e => { this.entries = e; }));
    this.subs.push(this.svc.open$.subscribe(s => {
      this.open = s.open;
      if (!s.open) { return; }
      // unseen first, then the rest (newest first, as listed in the data file)
      const unseen = this.entries.filter(e => !this.svc.isSeen(e.id));
      const at = s.focusId ? this.entries.findIndex(e => e.id === s.focusId) : -1;
      this.index = at >= 0 ? at : unseen.length ? this.entries.indexOf(unseen[0]) : 0;
      this.step = 0;
    }));
  }
  ngOnDestroy(): void { this.subs.forEach(s => s.unsubscribe()); }

  get entry(): WhatsNewEntry | null { return this.entries[this.index] ?? null; }
  get lastStep(): boolean { return !!this.entry && this.step >= this.entry.steps.length - 1; }
  isNew(e: WhatsNewEntry): boolean { return !this.svc.isSeen(e.id); }
  releasedText(e: WhatsNewEntry): string {
    const d = new Date(e.released + 'T00:00:00');
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  }

  pick(i: number): void { this.index = i; this.step = 0; }
  next(): void {
    if (!this.entry) { return; }
    if (!this.lastStep) { this.step++; return; }
    // last slide of this module: move on to the next unseen one, if any
    this.svc.markSeen([this.entry.id]);
    const nextNew = this.entries.findIndex((e, i) => i !== this.index && this.isNew(e));
    if (nextNew >= 0) { this.pick(nextNew); } else { this.close(); }
  }
  back(): void { if (this.step > 0) { this.step--; } }
  goTo(i: number): void { this.step = i; }

  openModule(): void {
    if (!this.entry) { return; }
    this.svc.markSeen([this.entry.id]);
    this.svc.closePopup();
    this.router.navigateByUrl(this.entry.route);
  }
  tour(): void {
    if (!this.entry) { return; }
    this.svc.markSeen([this.entry.id]);
    this.svc.startTour(this.entry);
  }
  /** "Got it": nothing here opens by itself again. */
  done(): void { this.svc.markSeen(this.entries.map(e => e.id)); this.close(); }
  /** "Later": closes without marking anything — it comes back next login. */
  close(): void { this.svc.closePopup(); }

  @HostListener('document:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    if (!this.open) { return; }
    if (ev.key === 'Escape') { this.close(); }
    else if (ev.key === 'ArrowRight') { this.next(); }
    else if (ev.key === 'ArrowLeft') { this.back(); }
  }
}
