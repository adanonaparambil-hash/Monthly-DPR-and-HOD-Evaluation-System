import { Injectable } from '@angular/core';
import { HttpClient, HttpParams, HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import { DPRReview, ProofhubTaskDto, DPRMonthlyReviewListingRequest,AppraisalAccessRequest } from '../models/task.model';
import { EmployeeProfileUpdateDto, DropDownMasterDto, DropDownChildDto, Notification, ClearNotificationRequest, SendEmailRequest, NoticeSaveDto, NoticePagedRequestDto, HodMasterRequestDto } from '../models/common.model';
import { EmployeeExitRequest, MyApprovalRequest, EmployeeApprovalInboxRequest, UpdateExitApprovalRequest, EmployeeRejoiningDto,EmployeeByodDto, SaveFlowConfigRequest} from '../models/employeeExit.model';
import { TaskSaveDto, DeleteTaskRequest, TaskTimerActionDto, TaskCommentDto, ToggleFavouriteCategoryRequest, TaskCategoryRequest, UserBreakRequest, TaskFieldMappingRequest, TaskBulkApprovalRequest, UserDailyLogHistoryRequest, DecreaseTimeLogRequest, UserTaskDayLogHistoryRequest } from '../models/TimeSheetDPR.model';
import { LpoDashboardRequest ,GrnDashboardRequest ,ProjectDashboardRequest ,TopSupplierRequest ,FacilitiesDashboardRequest,SupplierTransactionRequest } from '../models/axpertDashBoard.model';
import { WirListRequest } from '../models/wir.model';
import { MirListRequest } from '../models/mir.model';
import { QaqcDrillRequest, QaqcWeeklyRequest } from '../models/qaqcWeekly.model';
import { QtbtListRequest } from '../models/qtbt.model';
import { NcrListRequest } from '../models/ncr.model';
import { NcrRespListRequest } from '../models/ncr-resp.model';
import { NcrClosureListRequest } from '../models/ncr-closure.model';
import { SorListRequest } from '../models/sor.model';
import { SupplierReportRequest } from '../models/financeReport.model';


@Injectable({
  providedIn: 'root'
})

export class Api {
  private readonly apiUrl = `${environment.apiBaseUrl}/api`;

  /**
   * Ceiling for the supplier reports. HttpClient has NO default timeout, so
   * without this a slow query leaves the page spinning with no error and no way
   * out. Set ABOVE the API's own 150s database timeout, so the server's real
   * message wins whenever it manages to produce one.
   */
  private readonly REPORT_TIMEOUT_MS = 180000;

  constructor(private http: HttpClient) { }

  // Handle HTTP errors, especially session expiry and 431 errors
  private handleError = (error: HttpErrorResponse): Observable<never> => {
    if (error.status === 401) {
      // Session expired - will be handled by AuthInterceptor
      console.log('API call failed due to session expiry');
    } else if (error.status === 431) {
      // Request header fields too large - will be handled by AuthInterceptor
      console.log('API call failed due to large headers (431)');
    }
    return throwError(() => error);
  }



  login(username: string, password: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/Login/UserLogin`, { username, password })
      .pipe(catchError(this.handleError));
  }


  setpassword(username: string, password: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/Login/setpassword`, { username, password });
  }


  insertDpr(review: DPRReview): Observable<any> {
    return this.http.post(`${this.apiUrl}/DPRReview/InsertDPREmployeeReviewDetails`, review);
  }

  updateDPRReview(review: DPRReview): Observable<any> {
    return this.http.post(`${this.apiUrl}/DPRReview/HODReviewUpdate`, review);
  }


  GetDPREmployeeReviewDetails(dprId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DPRReview/GetDPREmployeeReviewDetails/${dprId}`);
  }


  GetUserProofhubTasks(email: string, startDate: string, endDate: string): Observable<any> {

    const params = new HttpParams()
      .set('email', email)
      .set('startDate', startDate)
      .set('endDate', endDate);

    return this.http.get(`${this.apiUrl}/proofhubtask/GetUserProofhubTasks`, { params });
  }

  GetActiveKPIs(department?: string): Observable<any> {
    let params = '';
    if (department) {
      params = `?department=${department}`;
    }
    return this.http.get(`${this.apiUrl}/DPRReview/GetActiveKPIs${params}`);
  }



  summarizeTasks(tasks: ProofhubTaskDto[]): Observable<any> {
    return this.http.post(`${this.apiUrl}/ProofhubTask/SummarizeTasks`, tasks);

  }

  /**
   * MPR monthly work summary — asks the API to read that employee's DPR entries
   * for the given month and draft an editable summary via Claude.
   *
   * Separate from summarizeTasks() above, which goes through the n8n webhook.
   * This one calls Anthropic directly server-side.
   *
   * empId is optional: the API defaults to the caller's own token identity and
   * only honours an explicit id for HOD/CED.
   */
  getMprInsight(request: { empId?: string; month: number; year: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/AI/MprInsight`, request)
      .pipe(catchError(this.handleError));
  }


  GetMonthlyReviewListing(listingRequest: DPRMonthlyReviewListingRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DPRReview/GetMonthlyReviewListing`, listingRequest);
  }

  uploadDocument(formData: FormData): Observable<any> {
    return this.http.post(`${this.apiUrl}/Login/UploadDocument`, formData);
  }

  updateProfile(profile: EmployeeProfileUpdateDto): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/Login/UpdateProfile`, profile);
  }



  GetEmployeeProfile(empId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/Login/GetEmployeeProfile/${empId}`);
  }



  GetHodMasterList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/Login/GetHodMasterList`);
  }

  GetProjectManagerList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/Login/GetProjectManagerList`);
  }


  sendOtp(email: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/Login/SendEmailOTP`, { email }, { withCredentials: true });
  }


  verifyOtp(email: string, otp: string): Observable<any> {

    const request = {
      Email: email,
      Otp: otp
    };

    return this.http.post(`${this.apiUrl}/Login/VerifyEmailOTP`, request, { withCredentials: true });
  }

  ResendOtp(email: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/Login/ResendEmailOTP`, { email }, { withCredentials: true });
  }

  getDropDownValues(dropMasterId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetDropDownValues/${dropMasterId}`);
  }

  upsertDropMaster(masterDto: DropDownMasterDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/UpsertDropMaster`, masterDto);
  }

  upsertDropChildValue(childDto: DropDownChildDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/UpsertDropChildValue`, childDto);
  }



  
  GetUnreadNotificationCount(userId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetUnreadNotificationCount/${userId}`, {});
  }

  createNotification(notification: Partial<Notification>): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/UpsertNotification`, notification);
  }

  markNotificationAsRead(request: ClearNotificationRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/MarkAsReadNotification`, request);
  }

  deleteNotification(request: ClearNotificationRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/ClearNotification`, request);
  }

  SendEmail(notification: Partial<SendEmailRequest>): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/SendEmail`, notification);
  }


  GetExitEmployeeDetails(empId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetExitEmployeeDetails/${empId}`);
  }

  GetEmployeeDashBoardDetails(empId: string, month: number, year: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DashBoard/GetEmployeeDashBoardDetails/${empId}/${month}/${year}`);
  }

  GetHODDashBoardDetails(empId: string, month: number, year: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DashBoard/GetHODDashBoardDetails/${empId}/${month}/${year}`);
  }


  GetCEDDepartmentWiseDashBoardDetails(month: number, year: number, formType: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DashBoard/GetCEDDepartmentWiseDashBoardDetails/${month}/${year}/${formType}`);
  }


  GetEmployeeDetailsForcedDashboard(month: number, year: number, statusCondition: string, department: string | null, formType: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DashBoard/GetEmployeeDetailsForcedDashboard/${month}/${year}/${statusCondition}/${department}/${formType}`);
  }

  GetDepartmentList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetDepartmentList`);
  }

  GetDepartmentListForNotice(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetDepartmentList`);
  }


  GetTodaysBirthdaysAndQuotes(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetTodaysBirthdaysAndQuotes`);
  }


  GetEmployeeMasterList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetEmployeeMasterList`);
  }

  
  GetEmployeeListAll(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetEmployeeListAll`);
  }

  getEmployeePunchByDate(employeeId: string, date: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/getEmployeePunchByDate?employeeId=${employeeId}&date=${date}`);
  }



  GetEmpTypeApprovalFlow(formType: string = 'E', empType?: string | null): Observable<any> {
    let params = new HttpParams().set('formType', formType);
    if (empType) { params = params.set('empType', empType); }
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetEmpTypeApprovalFlow`, { params });
  }

  GetFlowConfig(formType: string = 'E'): Observable<any> {
    const params = new HttpParams().set('formType', formType);
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetFlowConfig`, { params });
  }

  SaveFlowConfig(dto: SaveFlowConfigRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/EmpExitForm/SaveFlowConfig`, dto);
  }

  InsertEmployeeExit(EmployeeExitRequest: EmployeeExitRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/EmpExitForm/InsertEmployeeExit`, EmployeeExitRequest);
  }


  GetMySubmittedRequests(MyApprovalRequest: MyApprovalRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/EmpExitForm/GetMySubmittedRequests`, MyApprovalRequest);
  }


  GetEmployeeExitSavedInfo(exitId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetEmployeeExitSavedInfo/${exitId}`);
  }


  UpdateExitApproval(updateExitApprovalRequest: UpdateExitApprovalRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/EmpExitForm/UpdateExitApproval`, updateExitApprovalRequest);
  }


  GetIssuedAssets(empId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetIssuedAssets/${empId}`);
  }


  //-------------------------------- TimeSheet --------------------------------


  /* ===================== CUSTOM FIELDS ===================== */

  getCustomFields(userid: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetCustomFields/${userid}`);
  }

  /* ===================== TASK ===================== */

  saveTaskBulk(request: TaskSaveDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveTaskBulk`, request);
  }

  executeTimer(request: TaskTimerActionDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/ExecuteTimer`, request);
  }

  /* ===================== COMMENTS ===================== */

  saveComment(request: TaskCommentDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveComment`, request);
  }

  getComments(taskId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetComments/${taskId}`);
  }

  /* ===================== ACTIVITY ===================== */

  getActivity(taskId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetActivity/${taskId}`);
  }

  /* ===================== FILE UPLOAD ===================== */

  uploadTimeSheetFile(
    taskId: number,
    userId: string,
    file: File
  ): Observable<any> {

    const formData = new FormData();
    formData.append('taskId', taskId.toString());
    formData.append('userId', userId);
    formData.append('file', file);

    return this.http.post(
      `${this.apiUrl}/DailyTimeSheet/UploadFileTimeSheetFile`,
      formData
    );
  }

  getTaskFiles(taskId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetTaskFiles/${taskId}`);
  }

  /* ===================== TASK CATEGORY ===================== */

  getUserTaskCategories(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetUserTaskCategories/${userId}`);
  }

  toggleFavouriteCategory(request: ToggleFavouriteCategoryRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/ToggleFavourite`, request);
  }

  saveTaskCategory(request: TaskCategoryRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveTaskCategory`, request);
  }

  /* ===================== MASTER DATA ===================== */

  getDepartmentList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetDepartmentList`);
  }

  getProjects(): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetProjects`);
  }

  getEmployeesByDepartment(departmentId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetByDepartment/${departmentId}`);
  }

  /* ===================== BREAK ===================== */

  userBreak(request: UserBreakRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/UserBreak`, request);
  }

  /* ===================== ACTIVE TASKS ===================== */

  getActiveTaskList(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/ActiveTaskList/${userId}`);
  }

  /* ===================== APPROVAL ===================== */

  getPendingApprovalUsers(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/PendingApprovalUsers/${userId}`);
  }

  /* ===================== FIELD MAPPING ===================== */

  saveTaskFieldMapping(request: TaskFieldMappingRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveMapping`, request);
  }



  getTaskById(taskId: number, userId: string, categoryId: number): Observable<any> {
    return this.http.get(
      `${this.apiUrl}/DailyTimeSheet/GetTaskById/${taskId}/${userId}/${categoryId}`
    );
  }

  deleteTask(request: DeleteTaskRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/DeleteTask`, request);
  }


  deleteTaskFile(fileId: number, userId: string) {
    const body = {
      fileId: fileId,
      userId: userId
    };

    return this.http.post<any>(
      `${this.apiUrl}/DailyTimeSheet/DeleteTaskFile`,
      body
    );
  }


  getCustomMappedFields(userId: string, categoryId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetCustomMappedFields/${categoryId}/${userId}`);
  }


  getDepartmentTaskCategories(department: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetDepartmentTaskCategories/${department}`);
  }

  bulkTaskApproval(request: TaskBulkApprovalRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/BulkTaskApproval`, request);
  }

  GetEmployeeApprovalListPaged(employeeId: string, pageNo: number, pageSize: number, fromDate: string | null, toDate: string | null, projectId: number, categoryId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetEmployeeApprovalListPaged/${employeeId}/${pageNo}/${pageSize}/${fromDate ?? ''}/${toDate ?? ''}/${projectId ?? 0}/${categoryId}`);
  }


  getUserDailyLogHistory(request: UserDailyLogHistoryRequest): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/DailyTimeSheet/GetUserDailyLogHistory`, request);
  }

  getOpenBreaks(request: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetOpenBreaks`, request);
  }

  // Lunch monitor — who is running a timer / on break / idle during lunch
  getLunchMonitor(request: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetLunchMonitor`, request);
  }

  exportOpenBreaks(request: any): Observable<Blob> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetOpenBreaks`, request, {
      responseType: 'blob'
    });
  }

  getByDepartment(departmentId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetByDepartment/${departmentId}`);
  }

  getAllFieldsAsync(departmentId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetAllFieldsAsync/${departmentId}`);
  }

  saveCustomField(CustomFieldDtolist: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveOrUpdateCustomField`, CustomFieldDtolist);
  }

  exportUserDailyLogHistory(request: UserDailyLogHistoryRequest): Observable<Blob> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/ExportUserDailyLogHistory`, request, {
      responseType: 'blob'
    });
  }

  getUserTaskDayLogHistory(request: UserTaskDayLogHistoryRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetUserTaskDayLogHistory`, request);
  }

  decreaseTimeLog(request: DecreaseTimeLogRequest): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/DailyTimeSheet/DecreaseTimeLogOnly`, request);
  }

  GetAutoClosedTaskCount(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetAutoClosedTaskCount/${userId}`);
  }

  updateCustomField(fieldData: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/UpdateCustomField`, fieldData);
  }

  deleteCustomField(fieldId: number, userId: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/DeleteCustomField`, { fieldId, userId });
  }

  saveNotice(request: NoticeSaveDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/SaveNotice`, request);
  }

  getUserNotices(userId: string, noticeId: number = 0, isOnLoad: string = 'Y'): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetUserNotices?userId=${userId}&noticeId=${noticeId}&IsOnLoad=${isOnLoad}`);
  }

  getUserNotifications(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetUserNotifications/${userId}`);
  }

  getNoticeById(noticeId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetNoticeById?noticeId=${noticeId}`);
  }

  getNoticesPaged(request: NoticePagedRequestDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/GetNoticesPaged`, request);
  }

  markNoticeAsRead(noticeId: number, userId: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/MarkAsReadNotice`, { noticeId, userId });
  }

  deleteNotice(noticeId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/DeleteNotice?NoticeId=${noticeId}`);
  }

  saveHodMaster(request: HodMasterRequestDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/SaveHodMaster`, request);
  }

  getHodMaster(employeeName: string = '', department: string = ''): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetHodMaster?employeeName=${employeeName}&department=${department}`);
  }

  getEmployeeList(empId: string = '', empName: string = '', department: string = '', designation: string = '', comloc: string = '', isDpr: string = '', pageNo: number = 1, pageSize: number = 500): Observable<any> {
    let url = `${this.apiUrl}/General/GetEmployeeList?empName=${encodeURIComponent(empName)}&department=${encodeURIComponent(department)}&designation=${encodeURIComponent(designation)}&pageNo=${pageNo}&pageSize=${pageSize}`;
    if (empId)   url += `&empId=${encodeURIComponent(empId)}`;
    if (comloc)  url += `&comloc=${encodeURIComponent(comloc)}`;
    if (isDpr)   url += `&isDpr=${encodeURIComponent(isDpr)}`;
    return this.http.get(url);
  }

  // ── IT Admin → Menu Management (PKG_MENU_ADMIN; the acting user comes from the token) ──
  menuAdminRights(): Observable<any> { return this.http.get(`${this.apiUrl}/MenuAdmin/Rights`); }
  menuAdminMenus(): Observable<any> { return this.http.get(`${this.apiUrl}/MenuAdmin/Menus`); }
  menuAdminSaveMenu(body: any): Observable<any> { return this.http.post(`${this.apiUrl}/MenuAdmin/SaveMenu`, body); }
  menuAdminDeleteMenu(menuId: number): Observable<any> { return this.http.delete(`${this.apiUrl}/MenuAdmin/DeleteMenu/${menuId}`); }
  menuAdminMenuUsers(menuId: number): Observable<any> { return this.http.get(`${this.apiUrl}/MenuAdmin/MenuUsers/${menuId}`); }
  menuAdminUserAccess(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/MenuAdmin/UserAccess/${encodeURIComponent(userId)}`);
  }
  menuAdminSaveUserAccess(body: { userId: string; access: { menuId: number; canAdd: string; canEdit: string; canDelete: string }[] }): Observable<any> {
    return this.http.post(`${this.apiUrl}/MenuAdmin/SaveUserAccess`, body);
  }
  menuAdminGrantMenuUsers(body: { menuId: number; userIds: string[]; canAdd: string; canEdit: string; canDelete: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/MenuAdmin/GrantMenuUsers`, body);
  }
  menuAdminRevokeMenuUser(body: { menuId: number; userId: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/MenuAdmin/RevokeMenuUser`, body);
  }
  menuAdminAuditLog(maxRows = 300): Observable<any> { return this.http.get(`${this.apiUrl}/MenuAdmin/AuditLog?maxRows=${maxRows}`); }

  // ── IT Admin → QA/QC Project Access (which projects each person sees on the QA/QC dashboard; the acting user comes from the token) ──
  qaqcAccessRights(): Observable<any> { return this.http.get(`${this.apiUrl}/QaqcAccess/Rights`); }
  qaqcAccessUsers(): Observable<any> { return this.http.get(`${this.apiUrl}/QaqcAccess/Users`); }
  qaqcAccessProjects(search = ''): Observable<any> { return this.http.get(`${this.apiUrl}/QaqcAccess/Projects?search=${encodeURIComponent(search)}`); }
  qaqcAccessProjectUsers(projectCode: string): Observable<any> { return this.http.get(`${this.apiUrl}/QaqcAccess/ProjectUsers?projectCode=${encodeURIComponent(projectCode)}`); }
  qaqcAccessUserAccess(userId: string): Observable<any> { return this.http.get(`${this.apiUrl}/QaqcAccess/UserAccess?userId=${encodeURIComponent(userId)}`); }
  qaqcAccessAddProjectUsers(body: { projectCode: string; userIds: string[] }): Observable<any> { return this.http.post(`${this.apiUrl}/QaqcAccess/AddProjectUsers`, body); }
  qaqcAccessRemoveProjectUser(body: { projectCode: string; userId: string }): Observable<any> { return this.http.post(`${this.apiUrl}/QaqcAccess/RemoveProjectUser`, body); }
  qaqcAccessSaveUserAccess(body: { userId: string; isAll: string; projectCodes: string[] }): Observable<any> { return this.http.post(`${this.apiUrl}/QaqcAccess/SaveUserAccess`, body); }
  qaqcAccessAuditLog(maxRows = 300): Observable<any> { return this.http.get(`${this.apiUrl}/QaqcAccess/AuditLog?maxRows=${maxRows}`); }

  // ── System Master → DPR Hours Exceptions (lower daily DPR target for a few employees; acting user from the token, PKG_DPR_HRS_EXC) ──
  dprHrsExcRights(): Observable<any> { return this.http.get(`${this.apiUrl}/DprHoursException/Rights`); }
  dprHrsExcReasons(): Observable<any> { return this.http.get(`${this.apiUrl}/DprHoursException/Reasons`); }
  dprHrsExcEmployees(search = ''): Observable<any> { return this.http.get(`${this.apiUrl}/DprHoursException/Employees?search=${encodeURIComponent(search)}`); }
  dprHrsExcList(): Observable<any> { return this.http.get(`${this.apiUrl}/DprHoursException/List`); }
  dprHrsExcSave(body: { excId: number | null; empId: string; dateFrom: string; dateTo: string; reasonCode: string; remarks: string | null }): Observable<any> {
    return this.http.post(`${this.apiUrl}/DprHoursException/Save`, body);
  }
  dprHrsExcCancel(body: { excId: number; note: string | null }): Observable<any> { return this.http.post(`${this.apiUrl}/DprHoursException/Cancel`, body); }

  // ── IT Admin → HOD Dashboard Access (other departments / Back Office view-only, linked people; the acting user comes from the token) ──
  hodDashAdminRights(): Observable<any> { return this.http.get(`${this.apiUrl}/HodDashAdmin/Rights`); }
  hodDashAdminOverview(): Observable<any> { return this.http.get(`${this.apiUrl}/HodDashAdmin/Overview`); }
  hodDashAdminSaveAccess(body: { hodId: string; allDepts: string; backOffice: string }): Observable<any> { return this.http.post(`${this.apiUrl}/HodDashAdmin/SaveAccess`, body); }
  hodDashAdminAddLink(body: { hodId: string; linkedId: string }): Observable<any> { return this.http.post(`${this.apiUrl}/HodDashAdmin/AddLink`, body); }
  hodDashAdminRemoveLink(body: { hodId: string; linkedId: string }): Observable<any> { return this.http.post(`${this.apiUrl}/HodDashAdmin/RemoveLink`, body); }
  hodDashAdminAuditLog(maxRows = 300): Observable<any> { return this.http.get(`${this.apiUrl}/HodDashAdmin/AuditLog?maxRows=${maxRows}`); }

  /** Whole-company workforce numbers (PKG_COMMON_LOOKUPS.SP_GET_WORKFORCE_INSIGHTS) — Employee Master calls it once on open. */
  getWorkforceInsights(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetWorkforceInsights`);
  }

  /** Staff who joined in a month (workers/labour excluded). month = 'YYYY-MM'; omit for the previous month. */
  getNewJoiners(month: string = ''): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetNewJoiners` + (month ? `?month=${encodeURIComponent(month)}` : ''));
  }

  /** Today's birthday / work-anniversary celebration for the logged-in user, not yet shown (0–2 rows). */
  getMyCelebrations(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetMyCelebrations`);
  }

  /** Marks a celebration as shown so it never appears again this year. celebType = 'BIRTHDAY' | 'ANNIVERSARY'. */
  markCelebrationSeen(celebType: string): Observable<any> {
    return this.http.post(`${this.apiUrl}/General/MarkCelebrationSeen`, { celebType });
  }

  getEmployeeMasterList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetEmployeeMasterList`);
  }

  // RejoinForm 
  saveEmployeeRejoining(request: EmployeeRejoiningDto): Observable<any> { 
    return this.http.post(`${this.apiUrl}/EmpExitForm/SaveEmployeeRejoining`, request);
  }
  
  getEmployeeRejoiningById(rejoinId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetEmployeeRejoiningById?rejoinId=${rejoinId}`);
  }

  // byod
  saveEmployeeByod(request: EmployeeByodDto): Observable<any> {
    return this.http.post(`${this.apiUrl}/EmpExitForm/SaveEmployeeByod`, request);
  }

  getEmployeeByodById(byodId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/EmpExitForm/GetEmployeeByodById?byodId=${byodId}`);
  }

  GetExitApprovalList(request: EmployeeApprovalInboxRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/EmpExitForm/GetExitApprovalList`, request);
  }

  // ── Leave Application (PKG_LEAVEFORM) ────────────────────────────────────
  GetLeaveTypes(): Observable<any> {
    return this.http.get(`${this.apiUrl}/LeaveForm/GetLeaveTypes`);
  }

  /** The signed-in employee's Axpert leave codes, each with the rule it follows. */
  GetMyLeaveTypes(): Observable<any> {
    return this.http.get(`${this.apiUrl}/LeaveForm/GetMyLeaveTypes`);
  }

  /** The employee withdraws their own pending application. */
  WithdrawLeave(leaveId: number, reason: string | null): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/WithdrawLeave`, { leaveId, reason });
  }

  /** "Approved by" list: HODs plus site in-charges (kind HOD | SIC). */
  GetLeaveApprovers(): Observable<any> {
    return this.http.get(`${this.apiUrl}/LeaveForm/GetLeaveApprovers`);
  }

  /** HR / Admin / Operations: send an approved leave to Axpert (MANUALLEAVEAPP_LIVE) again. */
  RetryLeaveAxpert(leaveId: number): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/RetryAxpert/${leaveId}`, {});
  }

  /** Submit. The document travels as base64 inside the JSON. */
  SaveLeaveApplication(request: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/SaveLeaveApplication`, request);
  }

  /** Details, handovers, approval steps, history and the document. */
  GetLeaveById(leaveId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/LeaveForm/GetLeaveById/${leaveId}`);
  }

  GetMyLeaveApplications(request: { status?: string; fromDate?: string; toDate?: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/GetMyLeaveApplications`, request);
  }

  /** status: P (default) waiting for me | A | R | ALL. */
  GetLeaveApprovalInbox(request: { status?: string; fromDate?: string | null; toDate?: string | null; employeeId?: string; department?: string; pageNo?: number; pageSize?: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/GetLeaveApprovalInbox`, request);
  }

  /** status: A approve | R reject (remarks required). */
  UpdateLeaveApproval(request: { approvalId: number; leaveId: number; status: 'A' | 'R'; remarks?: string; baseurl?: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/UpdateLeaveApproval`, request);
  }

  /** Old leave requests (old portal / Axpert), read-only. scope: M mine | T my team / departments | A all (HR, Admin, Operations). */
  GetOldLeaves(request: { scope: 'M' | 'T' | 'A'; fromDate?: string | null; toDate?: string | null; department?: string | null; employeeId?: string | null }): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/GetOldLeaves`, request);
  }

  /** { isViewAll, isHod, departments[] } — what the Leave Application Report may show this user. */
  GetLeaveAccess(): Observable<any> {
    return this.http.get(`${this.apiUrl}/LeaveForm/GetLeaveAccess`);
  }

  /** New-system leave: scope M mine | T my department(s) | A all. Dates filter the leave dates. */
  GetLeaveReport(request: { scope: 'M' | 'T' | 'A'; department?: string | null; employeeId?: string | null; status?: string | null; fromDate?: string | null; toDate?: string | null }): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/GetLeaveReport`, request);
  }

  /** Edit my application while nobody has acted on it (same body as SaveLeaveApplication + leaveId). */
  UpdateLeaveApplication(request: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/UpdateLeaveApplication`, request);
  }

  /** Add / replace the PDF of my pending or approved application. */
  UploadLeaveDocument(request: { leaveId: number; fileName: string; fileType: string; fileBase64: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/LeaveForm/UploadLeaveDocument`, request);
  }

  /** One PDF of an old leave request (index from 0) — only for someone who may see that request. */
  GetOldLeaveFile(source: string, oldId: number, index: number): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/LeaveForm/GetOldLeaveFile/${encodeURIComponent(source)}/${oldId}/${index}`, { responseType: 'blob' });
  }

  // ── Staff OT request (PKG_LEAVEFORM.SP_OT_*) ─────────────────────────────
  // The API always takes the person from the sign-in token. Business refusals
  // come back as 200 with success = false and a message.
  GetOtAccess(): Observable<any> {
    return this.http.get(`${this.apiUrl}/OtRequest/GetAccess`);
  }

  GetOtHods(): Observable<any> {
    return this.http.get(`${this.apiUrl}/OtRequest/GetHods`);
  }

  /** month is 1-12. */
  GetMyOtDays(request: { year: number; month: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/OtRequest/GetMyDays`, request);
  }

  /** Also used to request again after an HOD rejection. */
  SaveOtRequest(request: { workDate: string; hodId: string; brief: string; workedMin: number; baseUrl?: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/OtRequest/SaveRequest`, request);
  }

  CancelOtRequest(request: { requestId: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/OtRequest/CancelRequest`, request);
  }

  /** queue: H = HOD queue | O = Operations queue. */
  GetOtQueue(request: { queue: 'H' | 'O'; year: number; month: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/OtRequest/GetQueue`, request);
  }

  /** action: A approve / confirm | R reject (note required) | C revert to pending. */
  DecideOtRequests(request: { queue: 'H' | 'O'; action: 'A' | 'R' | 'C'; note?: string; requestIds: number[] }): Observable<any> {
    return this.http.post(`${this.apiUrl}/OtRequest/DecideRequests`, request);
  }

  GetOtRequest(requestId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/OtRequest/GetRequest/${requestId}`);
  }

  GetOtMonthReport(request: { year: number; month: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/OtRequest/GetMonthReport`, request);
  }

  // ── Finance reports (ADK2026 / Axpert supplier payments) ────────────────
  // Branch id AND name in one call, so the dropdown carries the id on each
  // option and picking a branch never needs a second lookup.
  GetFinanceBranchList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/FinanceReport/GetBranchList`);
  }

  GetFinanceCurrencyList(): Observable<any> {
    return this.http.get(`${this.apiUrl}/FinanceReport/GetCurrencyList`);
  }

  GetSupplierPaymentForecast(request: SupplierReportRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/FinanceReport/GetSupplierPaymentForecast`, request)
      .pipe(timeout(this.REPORT_TIMEOUT_MS));
  }

  GetSupplierOverdueAging(request: SupplierReportRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/FinanceReport/GetSupplierOverdueAging`, request)
      .pipe(timeout(this.REPORT_TIMEOUT_MS));
  }

  /**
   * How old the supplier report figures are.
   *
   * The reports read a snapshot rebuilt every 4 hours rather than
   * aggregating the whole company live - that is what took them from timing
   * out to under a second - so the screen has to be able to date them.
   */
  GetFinanceSnapshotStatus(): Observable<any> {
    return this.http.get(`${this.apiUrl}/FinanceReport/GetSnapshotStatus`);
  }

  /**
   * Vendors for the Vendor column filter, narrowed by the SAME branch and
   * status the report is using.
   *
   * That narrowing is not cosmetic. Of 6,183 vendors in the master, 2,277
   * appear in the snapshot at all, 907 have anything outstanding, and 622 do
   * for the default branch. An unfiltered list would mean most picks returned
   * an empty report, which reads as broken rather than as "owes nothing".
   */
  GetFinanceVendorList(branchName = 'ALL', branchId = 1, outstandingStatus = 'OUTSTANDING'): Observable<any> {
    const params = new HttpParams()
      .set('branchName', branchName)
      .set('branchId', String(branchId))
      .set('outstandingStatus', outstandingStatus);
    return this.http.get(`${this.apiUrl}/FinanceReport/GetVendorList`, { params });
  }

  // Axpert dashboard API
  GetLpoDashboard(request: LpoDashboardRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetLpoDashboard`, request);
  }

  GetGrnDashboard(request: GrnDashboardRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetGrnDashboard`, request);
  }

  GetProjectDashboard(request: ProjectDashboardRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetProjectDashboard`, request);
  }

  GetTopSuppliers(request: TopSupplierRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetTopSuppliers`, request);
  }

  GetFacilitiesDashboard(request: FacilitiesDashboardRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetFacilitiesDashboard`, request);
  }

  GetCompanyDropdown(): Observable<any> {
    return this.http.get(`${this.apiUrl}/AxpertDashBoard/GetCompanyDropdown`);
  }

  GetProjectDropdown(companies: string[] | null): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetProjectDropdown`, companies);
  }

  exportAPRUserReport(month: number, year: number, statusCondition: string, department: string | null, formType: string): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/DashBoard/exportEmployeeAppraisal/${month}/${year}/${statusCondition}/${department}/${formType}`, 
      {responseType: 'blob'});
  }

  validateAppraisalAccess(request: AppraisalAccessRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/DPRReview/validate-appraisal-access`, request);
  }

  /** MPR HOD-Evaluation ranking panel — approved monthly reviews for the HOD's department(s). */
  getDeptMprRanking(hodId: string, month: number, year: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/DPRReview/GetDeptMprRanking?hodId=${encodeURIComponent(hodId)}&month=${month}&year=${year}`)
      .pipe(catchError(this.handleError));
  }

  getUserMenus(userId: number | string): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetUserMenus?userId=${userId}`);
  }

  getSupplierTransactions(request: SupplierTransactionRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/AxpertDashBoard/GetSupplierTransactions`, { ...request, isExport: false });
  }

  
  exportSupplierTransactions(request: SupplierTransactionRequest): Observable<Blob> {
    return this.http.post(
      `${this.apiUrl}/AxpertDashBoard/GetSupplierTransactionsExport`,
      { ...request, isExport: true },
      { responseType: 'blob' }  
    );
  }


  //chnages for dpr

  // ── Log Analytics ─────────────────────────────────────────────────────────

  getLogFilterOptions(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetFilterOptions/${userId}`)
      .pipe(catchError(this.handleError));
  }

  getLogColPrefs(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetColPrefs/${userId}`)
      .pipe(catchError(this.handleError));
  }

  saveLogColPrefs(request: { userId: string; prefs: any[] }): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveColPrefs`, request)
      .pipe(catchError(this.handleError));
  }

  getAnalyticsSettings(userId: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/DailyTimeSheet/GetAnalyticsSettings/${userId}`)
      .pipe(catchError(this.handleError));
  }

  saveAnalyticsSetting(request: { userId: string; settingKey: string; settingValue: string }): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/SaveAnalyticsSetting`, request)
      .pipe(catchError(this.handleError));
  }

  getLogAnalytics(request: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetLogAnalytics`, request)
      .pipe(catchError(this.handleError));
  }

  getDprNotDoneList(request: { fromDate: string; toDate?: string | null; departmentId?: number | null; comLoc?: string | null; isDpr?: string | null }): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetDprNotDoneList`, request)
      .pipe(catchError(this.handleError));
  }

  getCedDprDashboard(request: { fromDate: string; toDate?: string | null }): Observable<any> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/GetCedDprDashboard`, request)
      .pipe(catchError(this.handleError));
  }

  /** Build an authenticated launch URL (AES token minted server-side) for an external menu link. */
  getExternalLaunchUrl(userId: string, menuId: number): Observable<any> {
    return this.http.get(`${this.apiUrl}/General/GetExternalLaunchUrl?userId=${encodeURIComponent(userId)}&menuId=${menuId}`)
      .pipe(catchError(this.handleError));
  }

  exportCedDprDashboard(request: { fromDate: string; toDate?: string | null }): Observable<Blob> {
    return this.http.post(`${this.apiUrl}/DailyTimeSheet/ExportCedDprDashboard`, request, { responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── DPR Dashboards (Employee + HOD) ─────────────────────────────────────────

  /** Employee DPR dashboard — 8 cursors in one call. Omit month/year for the current user-local month. */
  getDprEmployeeDashboard(empId: string, month?: number | null, year?: number | null): Observable<any> {
    let params = new HttpParams().set('empId', empId);
    if (month != null) params = params.set('month', month);
    if (year  != null) params = params.set('year', year);
    return this.http.get(`${this.apiUrl}/DprDash/Employee`, { params })
      .pipe(catchError(this.handleError));
  }

  /** HOD DPR dashboard — 11 cursors in one call. Omit department for all departments this HOD manages. */
  /** Team members on leave / overdue to return / just back — SP_GET_HOD_LEAVE_STATUS. */
  getDprHodLeave(hodId: string, department?: string | null): Observable<any> {
    let params = new HttpParams().set('hodId', hodId);
    if (department) params = params.set('department', department);
    return this.http.get(`${this.apiUrl}/DprDash/HodLeave`, { params })
      .pipe(catchError(this.handleError));
  }

  getDprHodDashboard(hodId: string, department?: string | null, month?: number | null, year?: number | null): Observable<any> {
    let params = new HttpParams().set('hodId', hodId);
    if (department) params = params.set('department', department);
    if (month != null) params = params.set('month', month);
    if (year  != null) params = params.set('year', year);
    return this.http.get(`${this.apiUrl}/DprDash/Hod`, { params })
      .pipe(catchError(this.handleError));
  }

  // ── WIR Reports ─────────────────────────────────────────────────────────────

  getWirList(request: WirListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/WIR/GetWirList`, request)
      .pipe(catchError(this.handleError));
  }

  getWirPdf(docid: string): Observable<Blob> {
    // docid goes as a query param — WIR numbers contain '/' which breaks URL paths
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/WIR/GetWirPdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── MIR Reports ─────────────────────────────────────────────────────────────
  // Served by the QAQC controller, which answers on both /api/QAQC and /api/WIR.
  // MIR uses the QAQC path; the WIR calls above keep their original path so
  // nothing about the live WIR screen changes.

  getMirList(request: MirListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetMirList`, request)
      .pipe(catchError(this.handleError));
  }

  getMirPdf(docid: string): Observable<Blob> {
    // Same reason as WIR: a MIR number contains '/' (ATC/P. 363 ISHC/MIR/26067)
    // and would be read as URL path segments if it were not a query param.
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/QAQC/GetMirPdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── QTBT Reports (QA/QC training evidence) ──────────────────────────────────
  // Same QAQC controller as MIR; its own two endpoints.

  getQtbtList(request: QtbtListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetQtbtList`, request)
      .pipe(catchError(this.handleError));
  }

  getQtbtPdf(docid: string): Observable<Blob> {
    // A QTBT number contains '/' (ATC/P. 411 VTA/QAQC/QTBT/0017), so it goes as a
    // query param rather than a URL path segment.
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/QAQC/GetQtbtPdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── NCR Issued (Non Conformance Report) ─────────────────────────────────────
  // Same QAQC controller as MIR / QTBT; its own two endpoints.

  getNcrList(request: NcrListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetNcrList`, request)
      .pipe(catchError(this.handleError));
  }

  getNcrPdf(docid: string): Observable<Blob> {
    // An NCR number contains '/' (ATC/P. 409 AMD/QAQC/NCR/0001), so it goes as a
    // query param rather than a URL path segment.
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/QAQC/GetNcrPdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── NCR Disposition and Acceptance ──────────────────────────────────────────
  // Same QAQC controller as MIR / QTBT / NCR Issued; its own two endpoints.

  getNcrRespList(request: NcrRespListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetNcrRespList`, request)
      .pipe(catchError(this.handleError));
  }

  getNcrRespPdf(docid: string): Observable<Blob> {
    // A response number contains '/' (e.g. ATC/P. 409 AMD/QAQC/NCRR/0001), so it goes as a
    // query param rather than a URL path segment.
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/QAQC/GetNcrRespPdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── NCR Request and Closure ─────────────────────────────────────────────────
  // Same QAQC controller as MIR / QTBT / NCR; its own two endpoints.

  getNcrClosureList(request: NcrClosureListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetNcrClosureList`, request)
      .pipe(catchError(this.handleError));
  }

  getNcrClosurePdf(docid: string): Observable<Blob> {
    // A request number contains '/', so it goes as a query param rather than a URL path segment.
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/QAQC/GetNcrClosurePdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }

  // ── Site Observation / Audit Reports (SOR / QSAR) ───────────────────────────
  // Same QAQC controller as MIR / QTBT / NCR; its own two endpoints.

  getSorList(request: SorListRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetSorList`, request)
      .pipe(catchError(this.handleError));
  }

  getSorPdf(docid: string): Observable<Blob> {
    // A report number contains '/' (ATC/P. 411 VTA/QAQC/SOR/0019), so it goes as a query param
    // rather than a URL path segment. Reports with many photos make a large PDF - allow for it.
    const params = new HttpParams().set('docid', docid);
    return this.http.get(`${this.apiUrl}/QAQC/GetSorPdf`, { params, responseType: 'blob' })
      .pipe(catchError(this.handleError));
  }


  // ── Weekly QA/QC dashboard ─────────────────────────────────────────────────
  // One call: per-project counts + the week used + the WIR / MIR status counts.
  // Answered by the QAQC controller (PKG_QAQC.SP_GET_QAQC_WEEKLY).

  getQaqcWeekly(request: QaqcWeeklyRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetQaqcWeekly`, request)
      .pipe(catchError(this.handleError));
  }

  // The records behind one count of the dashboard (SP_GET_QAQC_DRILL). Each record carries the document number the report
  // PDF calls above (getSorPdf / getNcrPdf / getQtbtPdf / getWirPdf / getMirPdf) take.
  getQaqcDrill(request: QaqcDrillRequest): Observable<any> {
    return this.http.post(`${this.apiUrl}/QAQC/GetQaqcDrill`, request)
      .pipe(catchError(this.handleError));
  }


  // ── Punch Details (/punch-details) — api/Punch (PKG_PUNCH) ────────────────
  // The viewer is the signed-in user (token); who may see whom is checked in the database.
  getPunchAccess(): Observable<any> {
    return this.http.get(`${this.apiUrl}/Punch/GetAccess`).pipe(catchError(this.handleError));
  }

  searchPunchEmployees(request: { text?: string | null; department?: string | null; includeInactive?: boolean }): Observable<any> {
    return this.http.post(`${this.apiUrl}/Punch/SearchEmployees`, request).pipe(catchError(this.handleError));
  }

  getPunchMonth(request: { employeeId?: string | null; year: number; month: number }): Observable<any> {
    return this.http.post(`${this.apiUrl}/Punch/GetMonth`, request).pipe(catchError(this.handleError));
  }

  /** Excel of one employee's month. A refusal comes back as a JSON blob ({ message }). */
  exportPunchMonth(request: { employeeId?: string | null; year: number; month: number }): Observable<HttpResponse<Blob>> {
    return this.http.post(`${this.apiUrl}/Punch/ExportMonth`, request, { responseType: 'blob', observe: 'response' });
  }

  /** Excel of a whole department (HOD of it, or a view-all user). */
  exportPunchDepartment(request: { department: string; year: number; month: number }): Observable<HttpResponse<Blob>> {
    return this.http.post(`${this.apiUrl}/Punch/ExportDepartment`, request, { responseType: 'blob', observe: 'response' });
  }

}

