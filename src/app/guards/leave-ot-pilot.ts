import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { homeRouteFor } from '../utils/home-route';

/**
 * LIVE PILOT (2026-12-06): the new Leave + Staff OT modules and their "What's new"
 * announcements are shown ONLY to these users while they are tested on live.
 *
 * To open them to everyone later: set LEAVE_OT_PILOT_ONLY = false (one line) and publish.
 * To add a tester: add the employee code to LEAVE_OT_PILOT_USERS.
 */
export const LEAVE_OT_PILOT_ONLY = true;
export const LEAVE_OT_PILOT_USERS = ['ITS16', 'ITS41', 'ITS48'];

/** Employee code of the signed-in user, upper-case. */
export function sessionEmpCode(): string {
  try {
    const s = JSON.parse(localStorage.getItem('current_user') || '{}');
    return (s?.empId ?? s?.employeeId ?? s?.userId ?? s?.id ?? '').toString().trim().toUpperCase();
  } catch { return ''; }
}

/** true when the Leave / OT modules may be shown to this user. */
export function isLeaveOtUser(code: string = sessionEmpCode()): boolean {
  return !LEAVE_OT_PILOT_ONLY || LEAVE_OT_PILOT_USERS.includes((code || '').toString().trim().toUpperCase());
}

/** Route guard: a typed / bookmarked URL is blocked too, not just the menu link. */
export const leaveOtPilotGuard: CanActivateFn = () =>
  isLeaveOtUser() ? true : inject(Router).parseUrl(homeRouteFor());
