/* ════════════════════════════════════════════════════════════════════════
   OT Request — shared model, Holiday Allowance Policy rules and the converters
   from the api/OtRequest rows (mapMyDays / mapQueue / mapHods).
   Used by the submission page (ot-request) and the approval page (ot-approvals).
   ════════════════════════════════════════════════════════════════════════ */

export interface OtTask { name: string; remark: string; mins: number; /** remarks typed on the DPR logs */ note?: string; }

export type HodState = 'PENDING' | 'APPROVED' | 'REJECTED';
/** WAITING = not with Operations yet (HOD has not approved) */
export type OpsState = 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type Allow = 'full' | 'half' | 'none';
export type Stage = 'hod' | 'ops' | 'done' | 'hod-rejected' | 'ops-rejected';

/** One eligible day of one employee: punches + DPR, with or without a request. */
export interface OtDay {
  empId: string;
  date: string;          // YYYY-MM-DD
  special: string;       // '' = Saturday
  punches: string[];     // 'HH:MM:SS', chronological
  site: string;
  tasks: OtTask[];
  /** from the database: the day is open for a (new) request */
  canRequest?: boolean;
}

export interface OtRequest {
  id: number;
  empId: string;
  empName: string;
  dept: string;
  date: string;
  special: string;
  punches: string[];
  site: string;
  tasks: OtTask[];
  task: string;          // short task title the employee typed
  worked: number;        // minutes the employee logged
  brief: string;
  hodId: string;
  hodName: string;
  hod: HodState;
  hodRemark: string;
  ops: OpsState;
  opsRemark: string;
  requestedOn: string;   // ISO
  /** from the database — what the signed-in person may do with this request */
  canCancel?: boolean;
  canAct?: boolean;
  canRevert?: boolean;
  /** copied from the old portal (its RIDU) */
  oldRef?: number | null;
}

export interface Hod { id: string; name: string; isDefault: boolean; /** departments they head (or 'OT approver') */ depts: string; }

// ── policy ──────────────────────────────────────────────────────────────────

export const HALF_DAY_MIN = 4 * 60;

export const POLICY: { icon: string; title: string; points: string[] }[] = [
  { icon: 'fa-users', title: 'Eligibility', points: [
    'All Head Office staff who follow regular working hours, and all project engineers deployed across sites in Oman.'] },
  { icon: 'fa-file-lines', title: 'Documentation', points: [
    'Log overtime hours here (Staff OT Request).',
    'HODs verify and approve the entries.',
    'Proper punching and DPR entries are mandatory.',
    'HODs must also log their own OT hours to be eligible.'] },
  { icon: 'fa-wallet', title: 'Allowance details', points: [
    'Either an additional half-day or full-day salary.'] },
  { icon: 'fa-calendar-check', title: 'Payment', points: [
    'Paid with the salary of the following month.',
    'No allowance if the minimum requirements are not met.'] },
  { icon: 'fa-triangle-exclamation', title: 'Non-compliance', points: [
    'Discrepancies in OT logs may lead to corrective action.'] }
];

export const ALLOW_LABEL: Record<Allow, string> = { full: 'Full-day allowance', half: 'Half-day allowance', none: 'Not eligible by punches' };
export const STAGE_LABEL: Record<Stage, string> = {
  hod: 'Pending HOD', ops: 'With Operations', done: 'Confirmed', 'hod-rejected': 'HOD rejected', 'ops-rejected': 'Operations rejected'
};

// ── rules ───────────────────────────────────────────────────────────────────

export function toSec(t: string): number { const [h, m, s = 0] = t.split(':').map(Number); return h * 3600 + m * 60 + s; }

/** Time inside in/out pairs (in→out, break in→out …) — not first-to-last. */
export function workMin(punches: string[]): number {
  const p = punches.map(toSec);
  let s = 0;
  for (let i = 0; i + 1 < p.length; i += 2) { s += p[i + 1] - p[i]; }
  return Math.round(s / 60);
}

/** Policy 3: four valid punches (break out + in) = full day; ≥4 h with ≥2 punches = half day. */
export function allowance(punches: string[]): Allow {
  if (punches.length >= 4) { return 'full'; }
  return punches.length >= 2 && workMin(punches) >= HALF_DAY_MIN ? 'half' : 'none';
}

export function dprMin(tasks: OtTask[]): number { return tasks.reduce((s, t) => s + t.mins, 0); }

export function stage(r: OtRequest): Stage {
  if (r.hod === 'REJECTED') { return 'hod-rejected'; }
  if (r.hod === 'PENDING') { return 'hod'; }
  if (r.ops === 'REJECTED') { return 'ops-rejected'; }
  return r.ops === 'APPROVED' ? 'done' : 'ops';
}

export function stageCls(s: Stage): string {
  return s === 'done' ? 'ok' : s === 'hod-rejected' || s === 'ops-rejected' ? 'bad' : s === 'ops' ? 'info' : 'warn';
}

export interface Checks { ok: boolean; text: string; }
export function checks(punches: string[], tasks: OtTask[]): Checks[] {
  const n = punches.length, w = workMin(punches), d = dprMin(tasks);
  return [
    { ok: n >= 2, text: n >= 2 ? `${n} valid punches` : (n ? 'Only one punch' : 'No punches') },
    { ok: w >= HALF_DAY_MIN, text: `${hm(w)} worked between punches (4h needed)` },
    { ok: n >= 4, text: n >= 4 ? 'Break out and break in punched' : 'No break punches — needed for a full day' },
    { ok: d > 0, text: d > 0 ? `DPR logged — ${hm(d)}` : 'No DPR logged for the day' }
  ];
}

/** Punch bar between 06:00 and 20:00: worked pairs as segments, an unpaired punch as a dot. */
export interface Bar { segs: { l: number; w: number; t: string }[]; pts: { l: number; t: string }[]; }
export function bar(punches: string[]): Bar {
  const S = 6 * 3600, E = 20 * 3600;
  const pc = (v: number) => Math.max(0, Math.min(100, (v - S) / (E - S) * 100));
  const p = punches.map(toSec), out: Bar = { segs: [], pts: [] };
  for (let i = 0; i < p.length; i += 2) {
    if (p[i + 1] === undefined) { out.pts.push({ l: pc(p[i]), t: punches[i] }); }
    else { out.segs.push({ l: pc(p[i]), w: pc(p[i + 1]) - pc(p[i]), t: `${punches[i].slice(0, 5)} – ${punches[i + 1].slice(0, 5)}` }); }
  }
  return out;
}
export const BAR_TICKS = ['06:00', '09:00', '12:00', '15:00', '18:00', '20:00'];
export const BAR_GRID = [9, 12, 15, 18].map(h => (h - 6) / 14 * 100);

// ── formatting ──────────────────────────────────────────────────────────────

export function hm(min: number): string {
  const m = Math.max(Math.round(min), 0);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
export function hhmm(min: number): string {
  const m = Math.max(Math.round(min), 0);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
export function dateOf(iso: string): Date { const p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
export function isoOf(d: Date): string { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
export function fmtLong(iso: string): string { return dateOf(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
export function fmtShort(iso: string): string { return dateOf(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }); }
export function fmtStamp(iso: string): string {
  if (!iso) { return ''; }
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
export function initials(n: string): string { return (n || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase(); }
export function hue(id: string): number { let h = 0; for (const c of id) { h = (h * 31 + c.charCodeAt(0)) % 360; } return h; }
export function titleCase(s: string): string { return s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase()); }

/** Old-page rule: an OT month stays open for requests until the 8th of the next month. */
export function monthOpen(y: number, m: number, today = new Date()): boolean {
  const cur = today.getFullYear() * 12 + today.getMonth(), k = y * 12 + m;
  return k === cur || (k === cur - 1 && today.getDate() < 9);
}

export function csvDownload(name: string, head: string[], rows: (string | number)[][]): void {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const body = '﻿' + [head.map(q).join(','), ...rows.map(r => r.map(q).join(','))].join('\n');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 500);
}

// ── API → screen shape ──────────────────────────────────────────────────────
// The database returns flat rows (days / requests, punches, tasks as separate
// lists, status letters). These turn them into the OtDay / OtRequest the two
// screens already draw.

interface ApiPunch { workDate?: string | null; requestId?: number | null; seqNo: number; punchTime?: string | null; }
interface ApiTask { workDate?: string | null; requestId?: number | null; seqNo: number; taskName?: string | null; taskRemark?: string | null; minutes: number; taskNote?: string | null; }

const dayIso = (v?: string | null): string => (v ?? '').slice(0, 10);
const hodState = (s?: string | null): HodState => s === 'A' ? 'APPROVED' : s === 'R' ? 'REJECTED' : 'PENDING';
const opsState = (s?: string | null): OpsState => s === 'A' ? 'APPROVED' : s === 'R' ? 'REJECTED' : s === 'P' ? 'PENDING' : 'WAITING';

function punchesWhere(list: ApiPunch[], match: (p: ApiPunch) => boolean): string[] {
  return list.filter(match).sort((a, b) => a.seqNo - b.seqNo).map(p => (p.punchTime ?? '').trim()).filter(Boolean);
}
/** a request copied from the old portal has no rows in the new DPR tables: show the old DPR text and total as one line */
function withOldDpr(t: OtTask[], row: any): OtTask[] {
  if (t.length || row?.oldRef == null || !(Number(row?.dprMin) > 0)) { return t; }
  return [{ name: 'DPR (old portal)', remark: (row.taskSummary ?? '').toString(), mins: Number(row.dprMin) }];
}
function tasksWhere(list: ApiTask[], match: (t: ApiTask) => boolean): OtTask[] {
  return list.filter(match).sort((a, b) => a.seqNo - b.seqNo)
    .map(t => ({ name: t.taskName ?? '', remark: t.taskRemark ?? '', mins: t.minutes ?? 0, note: (t.taskNote ?? '').trim() }));
}

export function mapHods(rows: any[] | null | undefined): Hod[] {
  return (rows ?? []).map(h => ({ id: (h.hodId ?? '').toString(), name: titleCase((h.hodName ?? h.hodId ?? '').toString()), isDefault: h.isDefault === 'Y', depts: titleCase((h.departments ?? '').toString()) }));
}

/** GetMyDays → the month's OT days and the requests sitting on them. */
export function mapMyDays(data: any, me: { id: string; name: string }): { days: OtDay[]; requests: OtRequest[] } {
  const punches: ApiPunch[] = data?.punches ?? [];
  const tasks: ApiTask[] = data?.tasks ?? [];
  const days: OtDay[] = [];
  const requests: OtRequest[] = [];
  for (const d of (data?.days ?? []) as any[]) {
    const date = dayIso(d.workDate);
    const p = punchesWhere(punches, x => dayIso(x.workDate) === date);
    const t = withOldDpr(tasksWhere(tasks, x => dayIso(x.workDate) === date), d);
    const special = d.specialNote ?? '';
    const site = d.site ?? '';
    days.push({ empId: me.id, date, special, punches: p, site, tasks: t, canRequest: d.canRequest === 'Y' });
    if (d.requestId != null) {
      requests.push({
        id: d.requestId, empId: me.id, empName: me.name, dept: '', date, special, punches: p, site, tasks: t,
        task: d.taskSummary ?? '', worked: d.workedMin ?? 0, brief: d.brief ?? '',
        hodId: d.hodId ?? '', hodName: titleCase(d.hodName ?? ''), hod: hodState(d.hodStatus), hodRemark: d.hodNote ?? '',
        ops: opsState(d.opsStatus), opsRemark: d.opsNote ?? '', requestedOn: d.requestedOn ?? '', canCancel: d.canCancel === 'Y',
        oldRef: d.oldRef ?? null
      });
    }
  }
  return { days, requests };
}

/** GetQueue → the requests of one approval queue. */
export function mapQueue(data: any): OtRequest[] {
  const punches: ApiPunch[] = data?.punches ?? [];
  const tasks: ApiTask[] = data?.tasks ?? [];
  return ((data?.requests ?? []) as any[]).map(r => ({
    id: r.requestId, empId: r.empId ?? '', empName: titleCase(r.empName ?? r.empId ?? ''), dept: titleCase(r.department ?? ''),
    date: dayIso(r.workDate), special: r.specialNote ?? '',
    punches: punchesWhere(punches, x => x.requestId === r.requestId), site: r.site ?? '',
    tasks: withOldDpr(tasksWhere(tasks, x => x.requestId === r.requestId), r),
    task: r.taskSummary ?? '', worked: r.workedMin ?? 0, brief: r.brief ?? '',
    hodId: r.hodId ?? '', hodName: titleCase(r.hodName ?? ''), hod: hodState(r.hodStatus), hodRemark: r.hodNote ?? '',
    ops: opsState(r.opsStatus), opsRemark: r.opsNote ?? '', requestedOn: r.requestedOn ?? '',
    canAct: r.canAct === 'Y', canRevert: r.canRevert === 'Y', oldRef: r.oldRef ?? null
  }));
}

// ══ request history (TS_STAFF_OT_LOG via GetRequest) + DPR text ═════════════

export interface OtLogEntry { action: string; who: string; role: string; note: string; on: string; }

export function mapLog(rows: any[] | null | undefined): OtLogEntry[] {
  return (rows || []).map(x => ({
    action: (x.action || '').toString().trim().toUpperCase(),
    who: titleCase((x.actorName || x.actorId || '').toString().trim()),
    role: (x.actorRole || '').toString().trim().toUpperCase(),
    note: (x.note || '').toString().trim(),
    on: (x.actionOn || '').toString()
  }));
}

const LOG_LABEL: Record<string, string> = {
  CREATED: 'Requested', REREQUESTED: 'Requested again', CANCELLED: 'Cancelled',
  HOD_APPROVED: 'HOD approved', HOD_REJECTED: 'HOD rejected', HOD_REVERTED: 'HOD reverted to pending',
  OPS_APPROVED: 'Operations confirmed', OPS_REJECTED: 'Operations rejected', OPS_REVERTED: 'Operations reverted'
};
export function logLabel(a: string): string { return LOG_LABEL[a] || titleCase(a.replace(/_/g, ' ')); }
export function logCls(a: string): string {
  return /APPROVED$/.test(a) ? 'done' : /REJECTED$/.test(a) ? 'bad' : /CANCELLED|REVERTED/.test(a) ? 'warn' : 'cur';
}

/** the day's DPR as plain text — what the old page's "Copy" button put on the clipboard */
export function dprText(r: { date: string; tasks: OtTask[] }): string {
  if (!r.tasks.length) { return 'No DPR logged on ' + r.date; }
  return r.tasks.map((t, i) => `${i + 1}. ${t.name}${t.remark ? ' :- ' + t.remark : ''} (${hm(t.mins)})`).join('\n')
    + `\nTotal: ${hm(dprMin(r.tasks))}`;
}

// ══ HOD decision lock (same rule as PKG_OTFORM.OT_HOD_OPEN) ════════════════
/** the day of the next month on which HOD decisions on a month close */
export const HOD_CLOSE_DAY = 25;
/** HOD approve / reject / revert is open for a month in that month and in the next one until the 24th */
export function hodOpen(y: number, m: number, today = new Date()): boolean {
  const cur = today.getFullYear() * 12 + today.getMonth(), k = y * 12 + m;
  return k >= cur || (k === cur - 1 && today.getDate() < HOD_CLOSE_DAY);
}
/** "25 December 2026" — when HOD decisions on this month close */
export function hodCloseText(y: number, m: number): string {
  return new Date(y, m + 1, HOD_CLOSE_DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
