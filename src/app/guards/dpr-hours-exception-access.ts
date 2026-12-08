import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { homeRouteFor } from '../utils/home-route';
import { sessionEmpCode } from './leave-ot-pilot';

/**
 * System Master → DPR Hours Exceptions (2026-12-08): IT only for now.
 * This list only shows / hides the menu and blocks a typed URL. The real check is in the database
 * (PKG_DPR_HRS_EXC reads TM_DPR_HRS_EXC_ADMIN), so to give someone access add them in BOTH places.
 */
export const DPR_HOURS_EXCEPTION_USERS = ['ITS48', 'ITS41', 'ADN3549'];

export function isDprHoursExceptionUser(code: string = sessionEmpCode()): boolean {
  return DPR_HOURS_EXCEPTION_USERS.includes((code || '').toString().trim().toUpperCase());
}

export const dprHoursExceptionGuard: CanActivateFn = () =>
  isDprHoursExceptionUser() ? true : inject(Router).parseUrl(homeRouteFor());
