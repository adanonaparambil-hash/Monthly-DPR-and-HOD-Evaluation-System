/**
 * WHAT'S NEW — the announcements shown to users after login, and from the
 * "What's new" button in the header.
 *
 * To announce a new module, add one entry at the TOP of WHATS_NEW:
 *   id        unique and never reused (a user who saw an id never gets it again)
 *   route     where "Open" and "Take the tour" go
 *   access    'everyone' — the menu is in every user's sidebar (hard-coded menus)
 *             'menu'     — only users whose menu permissions (Menu Management)
 *                          contain `route` (or one of `menuRoutes`)
 *   showUntil after this date the popup no longer opens by itself; the entry
 *             stays in the "What's new" list for anyone who wants it
 *   steps     the tutorial slides in the popup (keep each text short)
 *   tour      optional on-page tour: CSS selectors on that page, highlighted
 *             one by one. A selector that is not on the page is skipped, so
 *             a renamed class only drops that step, it never breaks the page.
 *             Prefer [data-tour="..."] attributes added to the page.
 */

export interface WhatsNewStep {
  icon: string;          // Font Awesome class, e.g. 'fa-calendar-days'
  title: string;
  text: string;
  /** optional short bullet points under the text */
  points?: string[];
}

export interface TourStep {
  selector: string;
  title: string;
  text: string;
}

export interface WhatsNewEntry {
  id: string;
  title: string;
  tagline: string;
  icon: string;
  /** accent colour of the card */
  color: string;
  released: string;      // yyyy-MM-dd
  showUntil?: string;    // yyyy-MM-dd
  route: string;
  access: 'everyone' | 'menu';
  menuRoutes?: string[];
  steps: WhatsNewStep[];
  tour?: TourStep[];
}

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: 'leave-application-live-2026-12',
    title: 'Leave Application',
    tagline: 'Apply for leave, follow every approval and keep your records in one place.',
    icon: 'fa-umbrella-beach',
    color: '#10b981',
    released: '2026-11-23',
    showUntil: '2027-01-31',
    route: '/leave-application',
    access: 'everyone',
    steps: [
      {
        icon: 'fa-umbrella-beach',
        title: 'Leave is now in the portal',
        text: 'Apply for leave here instead of the old portal. HR still receives every approved leave in Axpert automatically.',
        points: ['Services → Form Services → Leave Application', 'Your old leave requests are still visible (read-only)']
      },
      {
        icon: 'fa-list-check',
        title: 'Choose the type and the dates',
        text: 'You see your own leave types. Some types have extra rules, shown on the form as soon as you pick them.',
        points: [
          'Annual leave: apply 30 days ahead, attach your air ticket, add a handover person',
          'Sick leave: attach the medical certificate (PDF)',
          'Leave can start at most 30 days back'
        ]
      },
      {
        icon: 'fa-people-arrows',
        title: 'Handover and approver',
        text: 'Add the colleagues who take over your work — each of them approves their part first. Then your HOD or site in-charge gives the final approval.',
        points: ['You are e-mailed and notified at every step']
      },
      {
        icon: 'fa-folder-open',
        title: 'Track, edit or withdraw',
        text: 'Past Reports → Leave Application Report lists every application with where it stands.',
        points: [
          'Edit until the first approver acts',
          'Withdraw while it is still pending',
          'Replace the PDF, print or save the form as PDF',
          '"Old system" shows your requests from the old portal'
        ]
      },
      {
        icon: 'fa-user-check',
        title: 'For approvers',
        text: 'Requests waiting for you are in Approvals → Leave Approvals. Open one, add a remark and approve or reject.'
      }
    ],
    tour: [
      { selector: '[data-tour="lv-approver"]', title: 'Your approver', text: 'Pick your HOD or site in-charge. They give the final approval.' },
      { selector: '[data-tour="lv-type"]', title: 'Leave type', text: 'Your own leave types. The rules for the one you pick appear on the right.' },
      { selector: '[data-tour="lv-dates"]', title: 'Dates', text: 'The number of days is worked out for you. Leave can start at most 30 days back.' },
      { selector: '[data-tour="lv-contact"]', title: 'Contact number', text: 'Filled from your profile. Change it if you will be on another number while away.' },
      { selector: '[data-tour="lv-handover"]', title: 'Handover', text: 'Add the people taking over your work. Each one approves before your HOD.' },
      { selector: '[data-tour="lv-flow"]', title: 'Approval flow', text: 'Who approves, and in which order.' },
      { selector: '[data-tour="lv-submit"]', title: 'Submit', text: 'Send it for approval. You can follow it in Leave Application Report.' }
    ]
  },
  {
    id: 'ot-request-live-2026-12',
    title: 'Staff OT Request',
    tagline: 'Log overtime on Saturdays and special working days for the holiday allowance.',
    icon: 'fa-business-time',
    color: '#6366f1',
    released: '2026-11-23',
    showUntil: '2027-01-31',
    route: '/ot-request',
    access: 'everyone',
    steps: [
      {
        icon: 'fa-business-time',
        title: 'Overtime requests are now online',
        text: 'Request the holiday allowance for the Saturdays and special working days you worked.',
        points: ['Services → Form Services → Staff OT Request']
      },
      {
        icon: 'fa-calendar-plus',
        title: 'Pick the day',
        text: 'Tap a dashed day in the calendar, or use "Request OT". Your punches and DPR for that day are filled in for you.',
        points: ['Open "Guidelines" for the half-day and full-day rules']
      },
      {
        icon: 'fa-chart-simple',
        title: 'Follow the approval',
        text: 'The month summary shows your hours and what your HOD approved. Filter the list or export it to CSV.',
        points: ['HODs approve in Approvals → Staff OT Approvals']
      }
    ],
    tour: [
      { selector: '.ox .hero-actions .monthnav', title: 'Month', text: 'Move between months. A lock means that month is closed for new requests.' },
      { selector: '.ox .hero-actions .btn.glass', title: 'Guidelines', text: 'The holiday allowance rules: what counts as a half day and a full day.' },
      { selector: '.ox .hero-actions .btn.white', title: 'Request OT', text: 'Start a new request for a day you worked.' },
      { selector: '.ox .kpis', title: 'Your month', text: 'Requests, hours, and how many your HOD has approved.' },
      { selector: '.ox .side .cal', title: 'Calendar', text: 'Dashed days can be requested. Colours show approved, pending and rejected days.' },
      { selector: '.ox .panel.reqs', title: 'Your requests', text: 'Open one to see its details and approval. Filter, search or export.' }
    ]
  }
];
