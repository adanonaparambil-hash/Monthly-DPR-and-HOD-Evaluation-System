import { Component, OnInit, OnDestroy, HostListener, ChangeDetectorRef } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Theme } from '../services/theme';
import { Api } from '../services/api';
import { AuthService } from '../services/auth.service';
import { ToasterService } from '../services/toaster.service';
import { ToasterComponent } from '../components/toaster/toaster.component';
import { TaskDetailsModalComponent } from '../components/task-details-modal/task-details-modal.component';
import { SessionService } from '../services/session.service';
import { TaskSaveDto, ActiveTaskListResponse, ActiveTaskDto, TaskCommentDto, TaskActivityDto } from '../models/TimeSheetDPR.model';
import { AvatarUtil } from '../utils/avatar.util';
import Swal from 'sweetalert2';

interface Task {
  id: number;
  title: string;
  description: string;
  status: 'NOT STARTED' | 'RUNNING' | 'COMPLETED' | 'PAUSED' | 'CLOSED' | 'AUTO CLOSED' | 'RE OPEN';
  category: string;
  categoryId?: number;
  loggedHours: string;
  totalHours: string;
  startDate: string;
  assignee: string;
  assigneeId?: string;
  assigneeImage?: string;
  assignees?: { userId: string; name: string; imageBase64?: string }[]; // multi-assignee (assignedByMe)
  progress: number;
  priority?: 'HIGH' | 'MEDIUM' | 'LOW';
  isFavorite?: boolean;
}

// Columns of the task table that can be sorted / filtered (the key doubles as the cell's CSS class)
type TaskColKey = 'category' | 'title' | 'start-date' | 'assignee' | 'logged' | 'total' | 'progress' | 'status';
interface TaskTableCol { key: TaskColKey; label: string; kind: 'list' | 'text' | 'date'; }
const TASK_STATUS_ORDER = ['AUTO CLOSED', 'RUNNING', 'PAUSED', 'RE OPEN', 'NOT STARTED', 'COMPLETED', 'CLOSED'];
const PROGRESS_BANDS = ['0%', '1 – 25%', '26 – 50%', '51 – 75%', '76 – 99%', '100%'];
const HOURS_BANDS = ['No time yet', 'Under 1 h', '1 – 4 h', '4 – 8 h', '8 h and more'];

interface NewTask {
  name: string;
  description: string;
  assignee: string;
  assignees: string[]; // Multiple assignees
  type: 'single' | 'continuous';
  date: string;
  estimatedHours: number;
  subtasks: Subtask[];
}

interface Subtask {
  id: number;
  name: string;
  completed: boolean;
  estimatedHours: number;
  isRunning: boolean;
  timeSpent: number;
}

interface Assignee {
  id: string;
  name: string;
  role: string;
}

interface CustomField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'dropdown' | 'textarea' | 'date';
  description: string;
  options?: string[];
  value?: any;
  fieldId?: number;
  isMapped?: 'Y' | 'N';
}

interface UploadedFile {
  id: string;
  name: string;
  size: number;
  type: string;
  uploadDate: Date;
  url?: string;
}

interface ActivityLog {
  id: string;
  type: 'timer_start' | 'timer_pause' | 'timer_stop' | 'status_change' | 'comment' | 'file_upload' | 'subtask_complete' | 'task_update';
  description: string;
  timestamp: Date;
  user: string;
  duration?: string;
  details?: any;
}

interface SubtaskDetailed {
  id: number;
  name: string;
  completed: boolean;
  estimatedHours: number;
  isRunning: boolean;
  timeSpent: number;
  startTime?: Date;
  totalLoggedTime: number;
}

interface TaskCategory {
  categoryId: number;
  categoryName: string;
  departmentId: number;
  departmentName?: string;
  sequenceNumber?: number;
  estimatedHours?: number;
  timeDisplay?: string;
  isFavourite?: 'Y' | 'N';
  isEditing?: boolean;
  selectedFields?: { fieldId: number; fieldName: string }[];
}

interface TaskCategoryResponse {
  success: boolean;
  message: string;
  data: {
    favouriteList: TaskCategory[];
    departmentList: TaskCategory[];
    allDepartmentList: TaskCategory[];
  };
}

@Component({
  selector: 'app-my-task',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, ToasterComponent, TaskDetailsModalComponent],
  templateUrl: './my-task.component.html',
  styleUrls: ['./my-task.component.css', './task-modal-new.css', './task-details-modal.css', './task-modal-glassmorphism.css', './my-task-modern.css']
})
export class MyTaskComponent implements OnInit, OnDestroy {
  isDarkMode = false;
  
  // Avatar utility for template access
  AvatarUtil = AvatarUtil;

  // Active task state
  hasActiveTask = false;
  activeTask: Task | null = null;

  // AUTO CLOSED tasks blocking
  autoClosedTaskCount = 0;
  isBlockedByAutoClosedTasks = false;

  // Timer and stats - will be updated from API
  activeTaskTimer = '00:00:00';
  punchedHours = '00:00';
  runningTime = '00:00';
  travelTime = '00:00';
  breakTime = '00:00';
  todayTotalHours = 0;
  lastPunchTime = '';

  // Weekly chart data from API
  weeklyHours: any[] = [];
  avgDailyHours: number = 0;

  // Chart dot tooltip
  chartTooltip: { visible: boolean; x: number; y: number; day: any } = { visible: false, x: 0, y: 0, day: null };

  showChartTooltip(event: MouseEvent, day: any, index: number) {
    const wrap = (event.currentTarget as SVGElement).closest('.lh-chart-wrap') as HTMLElement;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const svgEl = wrap.querySelector('svg') as SVGSVGElement;
    const svgRect = svgEl ? svgEl.getBoundingClientRect() : rect;
    const cx = this.getChartX(index);
    const cy = this.getChartY(index);
    // Map SVG coords to percentage of svg element width/height
    const xPct = (cx / 340) * 100;
    const yPct = (cy / 112) * 100;
    this.chartTooltip = { visible: true, x: xPct, y: yPct, day };
  }

  hideChartTooltip() {
    this.chartTooltip = { ...this.chartTooltip, visible: false };
  }

  
  // Active task timer management
  activeTaskTimerInterval: any = null;
  activeTaskElapsedSeconds = 0;
  activeTaskStartTime: Date | null = null;
  // Break management
  isOnBreak = false;
  breakStatus = 'NONE';
  breakReason: string | null = null;
  breakRemarks = '';
  breakId: number | null = null;
  
  // Break Tracker
  selectedBreakType: 'lunch' | 'travel' | 'quick' | null = null;
  isBreakRunning = false;
  isBreakPaused = false;
  breakTimerDisplay = '00:00:00';
  breakTimerCaption = 'Select break type to start';
  breakStartTime: Date | null = null;
  breakElapsedSeconds = 0;
  breakTimerInterval: any = null;

  // Task lists from API
  myTasksList: ActiveTaskDto[] = [];
  assignedByMeList: ActiveTaskDto[] = [];

  // Tab management
  activeTab = 'MY TASKS';
  myTasksCount = 13;
  assignedToOthersCount = 8;
  scheduledTasksCount = 0;
  searchTerm = '';

  // Pagination
  currentPage = 1;
  totalPages = 1;
  currentPageTasks = 0;
  totalTasks = 0;

  // Modal state
  showCreateTaskModal = false;
  showTaskDetailsModal = false;
  showSelectTaskModal = false;
  showCustomFieldsModal = false;
  showAddFieldModal = false;
  showManageTasksModal = false; // New modal for managing task categories
  selectedTask: Task | null = null;
  
  // Role flags from session
  isHOD = false;  // Flag to check if user is HOD
  /** Shows the "Manage Tasks" button: every HOD plus EXTRA_TASK_MANAGERS. Nothing else changes for them. */
  canManageTasks = false;
  /** Non-HOD users who also get the "Manage Tasks" button (employee ids, upper case). */
  private static readonly EXTRA_TASK_MANAGERS: readonly string[] = ['AKS6032'];
  
  // Properties for standalone task details modal
  selectedTaskIdForModal: number = 0;
  selectedUserIdForModal: string = '';
  selectedCategoryIdForModal: number = 0;
  selectedCategoryNameForModal: string = ''; // Category name for new tasks
  isTaskModalViewOnly: boolean = false; // View-only mode for "Assigned to Others"
  
  selectTaskActiveTab: 'favorites' | 'myDepartment' | 'all' = 'favorites';
  selectTaskSearchTerm = ''; // Search term for Select Task modal

  // Task Categories Management
  taskCategories: TaskCategory[] = [];
  favouriteList: TaskCategory[] = [];
  departmentList: TaskCategory[] = [];
  allDepartmentList: TaskCategory[] = [];
  manageDepartmentList: TaskCategory[] = []; // Populated from getDepartmentTaskCategories when Manage modal opens
  newTaskCategory: TaskCategory = { categoryId: 0, categoryName: '', departmentId: 0, departmentName: '', sequenceNumber: 0 };
  isAddingNewCategory = false;
  selectedDepartmentFilter = 'ALL'; // Department filter
  selectedManageDeptId: number = 0; // Department ID for manage modal filter
  selectedCategoryId: number | null = null; // Store selected category ID for logging hours

  // Fields selection for add/edit category form
  availableFields: any[] = [];
  fieldSearchTerm: string = '';
  showFieldsDropdown: boolean = false;
  newCategorySelectedFields: { fieldId: number; fieldName: string }[] = [];

  // Department Master List from API
  departmentMasterList: any[] = [];

  // Get departments for filter dropdown
  getDepartments(): string[] {
    const sourceList = this.manageDepartmentList.length > 0 ? this.manageDepartmentList : this.allDepartmentList;
    if (this.departmentMasterList.length > 0) {
      const deptNames = this.departmentMasterList.map(dept => dept.deptName);
      return ['ALL', ...deptNames];
    }
    // Fallback to task categories if API hasn't loaded yet
    const departments = sourceList.map(cat => cat.departmentName || 'Unknown');
    return ['ALL', ...Array.from(new Set(departments)).sort()];
  }

  // Get filtered task categories based on selected department
  getFilteredCategories(): TaskCategory[] {
    // When manage modal is open, only show manageDepartmentList (never fall back to allDepartmentList)
    if (this.showManageTasksModal) {
      return this.manageDepartmentList;
    }
    return this.allDepartmentList;
  }

  // Files tab only (subtasks tab removed)
  activeSubtaskTab: 'files' = 'files';
  uploadedFiles: UploadedFile[] = [];

  // Activity and History
  activeSidebarTab: 'comments' | 'history' = 'comments';
  activityLogs: TaskActivityDto[] = []; // Activity logs from API
  detailedSubtasks: SubtaskDetailed[] = [];
  taskComments: TaskCommentDto[] = []; // Comments from API

  // Selected task additional properties
  selectedTaskProject = 'marketing-q4';
  selectedTaskBudget = 1250.00;
  selectedTaskStartDate = '';
  selectedTaskEndDate = '2023-11-05';
  selectedTaskStatus: 'continuous' | 'closed' = 'continuous';
  selectedTaskPriority = 'medium';
  selectedTaskEstimatedHours: number = 40;
  selectedTaskDetailStatus = 'running';
  selectedTaskDepartment = 'engineering';
  selectedTaskClient = 'Acme Corporation';
  editMode = false;
  
  // Task details from API
  selectedTaskId = '';
  selectedTaskCategory = '';
  selectedTaskRunningTimer = '00:00:00';
  selectedTaskTotalHours = '0h';
  selectedTaskProgress = 0;

  // Editable task fields
  editableTaskTitle = 'Initial Design Sprint: UI Component Library';
  editableTaskDescription = 'The primary goal of this phase is to establish a cohesive UI component library for the new marketing dashboard. This includes defining color tokens, typography scales, and building core components like buttons, inputs, and navigation patterns. All assets should be documented in Figma and exported for the frontend team.';
  dailyRemarks = ''; // Daily remarks field

  // New task form data
  newTask: NewTask = {
    name: '',
    description: '',
    assignee: '',
    assignees: [], // Multiple assignees
    type: 'single',
    date: '',
    estimatedHours: 0,
    subtasks: []
  };

  // Custom Fields - Project Metadata Fields
  selectedCustomFields: CustomField[] = [];
  availableCustomFields: CustomField[] = []; // Will be loaded from API

  // Temporary selection for the add field modal
  tempSelectedFields: string[] = [];

  // Available assignees
  assignees: Assignee[] = [
    { id: 'me', name: 'Myself', role: 'Self' },
    { id: 'john', name: 'John Doe', role: 'Developer' },
    { id: 'sarah', name: 'Sarah Smith', role: 'Designer' },
    { id: 'alex', name: 'Alex Johnson', role: 'HOD' }
  ];

  // Employee Master List from API
  employeeMasterList: any[] = [];
  selectedAssigneeId: string = '';

  // Projects List from API
  projectsList: any[] = [];
  selectedProjectId: string = '';

  // Project dropdown state
  projectSearchTerm: string = '';
  isProjectDropdownVisible: boolean = false;

  // Assignee dropdown state
  assigneeSearchTerm: string = '';
  isAssigneeDropdownVisible: boolean = false;

  // Sample tasks data
  // Sample tasks data - will be populated from API
  tasks: Task[] = [];

  // Progress Circle 3D Properties
  taskProgress = 75;
  isDraggingProgress = false;
  isProgressAnimating = false;
  isProgressChanging = false;
  private progressCircle3DElement: HTMLElement | null = null;

  // Math functions for handle position
  Math = Math;

  constructor(
    private themeService: Theme,
    private api: Api,
    private authService: AuthService,
    private sessionService: SessionService,
    private toasterService: ToasterService,
    private cdr: ChangeDetectorRef,
    private route: ActivatedRoute,
    private router: Router
  ) { }

  ngOnInit() {
    // Subscribe to theme changes
    this.themeService.isDarkMode$.subscribe(isDark => {
      this.isDarkMode = isDark;
    });

    // Get current user data from session and check if HOD
    const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
    const hodFlag = (currentUser.isHOD || '').toString().toUpperCase();
    this.isHOD = hodFlag === 'H';
    // The "Manage Tasks" button: every HOD, plus the few named non-HOD users below
    const empId = (currentUser.empId || currentUser.employeeId || '').toString().trim().toUpperCase();
    this.canManageTasks = this.isHOD || MyTaskComponent.EXTRA_TASK_MANAGERS.includes(empId);
    console.log('My Task - User is HOD:', this.isHOD, 'HOD Flag:', hodFlag);

    // Initialize component
    this.initializeDetailedSubtasks();

    // Initialize with no active task - will be set by loadActiveTasks()
    this.activeTask = null;
    this.hasActiveTask = false;

    // Load employee master list for assignee dropdown
    this.loadEmployeeMasterList();

    // Load projects list for project dropdown
    this.loadProjectsList();

    // Load custom fields from API
    this.loadCustomFields();

    // Load task categories from API
    this.loadTaskCategories();

    // Load department list for filter dropdown
    this.loadDepartmentList();

    // Set logged-in user as default assignee
    this.setLoggedInUserAsDefaultAssignee();

    // If opened from an assignment notification (?taskId=...), remember which task
    // to auto-open once the task list finishes loading.
    this.route.queryParams.subscribe(params => {
      const id = parseInt(params['taskId'], 10);
      if (!isNaN(id) && id > 0) {
        this.pendingOpenTaskId = id;
        // If the list is already loaded, open immediately; otherwise the load callback handles it.
        if (this.tasks && this.tasks.length > 0) {
          this.handlePendingTaskOpen();
        }
      }
    });

    // Load active tasks from API - this will set the active task if one is running
    this.loadActiveTasks();

    // Check AUTO CLOSED tasks count
    this.checkAutoClosedTasksCount();
  }

  // Load Employee Master List from API
  loadEmployeeMasterList(): void {
    this.api.GetEmployeeMasterList().subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.employeeMasterList = response.data.map((emp: any) => ({
            idValue: emp.idValue || emp.empId || emp.id || emp.employeeId,
            description: emp.description || emp.employeeName || emp.name,
            email: emp.email || emp.Email || emp.emailId || emp.EmailId,
            phoneNumber: emp.phoneNumber || emp.PhoneNumber || emp.phone || emp.Phone
          }));
          console.log('Employee Master List loaded for assignee dropdown:', this.employeeMasterList.length, 'employees');

          // Set default assignee after list is loaded
          this.setLoggedInUserAsDefaultAssignee();
        } else if (response && Array.isArray(response)) {
          // Handle direct array response
          this.employeeMasterList = response.map((emp: any) => ({
            idValue: emp.idValue || emp.empId || emp.id || emp.employeeId,
            description: emp.description || emp.employeeName || emp.name,
            email: emp.email || emp.Email || emp.emailId || emp.EmailId,
            phoneNumber: emp.phoneNumber || emp.PhoneNumber || emp.phone || emp.Phone
          }));
          console.log('Employee Master List loaded (direct array):', this.employeeMasterList.length, 'employees');

          // Set default assignee after list is loaded
          this.setLoggedInUserAsDefaultAssignee();
        }
      },
      error: (error: any) => {
        console.error('Error loading employee master list:', error);
        // Keep using default assignees if API fails
      }
    });
  }

  // Load Projects List from API
  loadProjectsList(): void {
    this.api.getProjects().subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.projectsList = response.data.map((project: any) => ({
            projectId: project.projectId || project.ProjectId || project.id,
            projectName: project.projectName || project.ProjectName || project.name,
            departmentId: project.departmentId || project.DepartmentId,
            isActive: project.isActive || project.IsActive
          }));
          console.log('Projects List loaded:', this.projectsList.length, 'projects');
        } else if (response && Array.isArray(response)) {
          // Handle direct array response
          this.projectsList = response.map((project: any) => ({
            projectId: project.projectId || project.ProjectId || project.id,
            projectName: project.projectName || project.ProjectName || project.name,
            departmentId: project.departmentId || project.DepartmentId,
            isActive: project.isActive || project.IsActive
          }));
          console.log('Projects List loaded (direct array):', this.projectsList.length, 'projects');
        }
      },
      error: (error: any) => {
        console.error('Error loading projects list:', error);
        // Keep empty list if API fails
      }
    });
  }

  // Load Custom Fields from API
  loadCustomFields(): void {
    // Get current user ID from session
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    this.api.getCustomFields(userId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.availableCustomFields = response.data.map((field: any) => ({
            key: field.fieldName?.toLowerCase().replace(/\s+/g, '_') || `field_${field.fieldId}`,
            label: field.fieldName || 'Custom Field',
            type: this.mapFieldType(field.fieldType),
            description: `${field.fieldName} field`,
            options: field.options || [],
            fieldId: field.fieldId
          }));
          console.log('Custom Fields loaded:', this.availableCustomFields.length, 'fields');
        } else if (response && Array.isArray(response)) {
          // Handle direct array response
          this.availableCustomFields = response.map((field: any) => ({
            key: field.fieldName?.toLowerCase().replace(/\s+/g, '_') || `field_${field.fieldId}`,
            label: field.fieldName || 'Custom Field',
            type: this.mapFieldType(field.fieldType),
            description: `${field.fieldName} field`,
            options: field.options || [],
            fieldId: field.fieldId
          }));
          console.log('Custom Fields loaded (direct array):', this.availableCustomFields.length, 'fields');
        }
      },
      error: (error: any) => {
        console.error('Error loading custom fields:', error);
        // Keep default fields if API fails
      }
    });
  }

  // Map API field type to component field type (case-insensitive)
  mapFieldType(apiFieldType: string): 'text' | 'number' | 'dropdown' | 'textarea' | 'date' {
    if (!apiFieldType) return 'text';
    
    // Convert to uppercase for case-insensitive comparison
    const normalizedType = apiFieldType.toUpperCase();
    
    const typeMap: { [key: string]: 'text' | 'number' | 'dropdown' | 'textarea' | 'date' } = {
      'TEXT': 'text',
      'DROPDOWN': 'dropdown',
      'NUMBER': 'number',
      'TEXTAREA': 'textarea',
      'DATE': 'date'
    };
    
    return typeMap[normalizedType] || 'text';
  }

  // Load Task Files from API
  loadTaskFiles(taskId: number): void {
    // Clear existing files
    this.uploadedFiles = [];
    
    this.api.getTaskFiles(taskId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.uploadedFiles = response.data.map((file: any) => ({
            id: file.fileId?.toString() || '',
            name: file.fileName || 'Unknown File',
            size: file.fileSizeKb ? file.fileSizeKb * 1024 : 0, // Convert KB to bytes
            type: file.fileType || 'application/octet-stream',
            uploadDate: file.uploadedOn ? new Date(file.uploadedOn) : new Date(),
            url: file.fileContentBase64 || file.fileContent || undefined
          }));
          console.log('Task files loaded:', this.uploadedFiles.length, 'files for task', taskId);
        } else if (response && Array.isArray(response.data)) {
          // Handle direct array response
          this.uploadedFiles = response.data.map((file: any) => ({
            id: file.fileId?.toString() || '',
            name: file.fileName || 'Unknown File',
            size: file.fileSizeKb ? file.fileSizeKb * 1024 : 0,
            type: file.fileType || 'application/octet-stream',
            uploadDate: file.uploadedOn ? new Date(file.uploadedOn) : new Date(),
            url: file.fileContentBase64 || file.fileContent || undefined
          }));
          console.log('Task files loaded (direct array):', this.uploadedFiles.length, 'files');
        }
      },
      error: (error: any) => {
        console.error('Error loading task files:', error);
        // Keep empty array if API fails
        this.uploadedFiles = [];
      }
    });
  }

  // Load Task Comments from API
  loadComments(taskId: number): void {
    // Clear existing comments
    this.taskComments = [];
    
    this.api.getComments(taskId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.taskComments = response.data.map((comment: any) => ({
            commentId: comment.commentId || 0,
            taskId: comment.taskId || taskId,
            userId: comment.userId || '',
            comments: comment.comments || '',
            submittedOn: comment.submittedOn || new Date().toISOString(),
            empName: comment.empName || 'Unknown User',
            profileImage: comment.profileImage || undefined,
            profileImageBase64: comment.profileImageBase64 || undefined
          }));
          console.log('Task comments loaded:', this.taskComments.length, 'comments for task', taskId);
        } else if (response && Array.isArray(response.data)) {
          // Handle direct array response
          this.taskComments = response.data.map((comment: any) => ({
            commentId: comment.commentId || 0,
            taskId: comment.taskId || taskId,
            userId: comment.userId || '',
            comments: comment.comments || '',
            submittedOn: comment.submittedOn || new Date().toISOString(),
            empName: comment.empName || 'Unknown User',
            profileImage: comment.profileImage || undefined,
            profileImageBase64: comment.profileImageBase64 || undefined
          }));
          console.log('Task comments loaded (direct array):', this.taskComments.length, 'comments');
        }
      },
      error: (error: any) => {
        console.error('Error loading task comments:', error);
        // Keep empty array if API fails
        this.taskComments = [];
      }
    });
  }

  // Load Task Activity from API
  loadActivity(taskId: number): void {
    // Clear existing activity logs
    this.activityLogs = [];
    
    this.api.getActivity(taskId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.activityLogs = response.data.map((activity: any) => {
            // Get employee name from ID if available
            const employeeName = activity.actionBy ? this.getEmployeeName(activity.actionBy) : '';
            
            return {
              activityId: activity.activityId || 0,
              taskId: activity.taskId || taskId,
              moduleName: activity.moduleName || '',
              recordId: activity.recordId || undefined,
              actionType: activity.actionType || '',
              actionBy: employeeName || activity.actionBy || '',
              actionDate: activity.actionDate || new Date().toISOString(),
              fieldName: activity.fieldName || undefined,
              oldValue: activity.oldValue || undefined,
              newValue: activity.newValue || undefined,
              description: activity.description || ''
            };
          });
          console.log('Task activity loaded:', this.activityLogs.length, 'activities for task', taskId);
        } else if (response && Array.isArray(response.data)) {
          // Handle direct array response
          this.activityLogs = response.data.map((activity: any) => {
            // Get employee name from ID if available
            const employeeName = activity.actionBy ? this.getEmployeeName(activity.actionBy) : '';
            
            return {
              activityId: activity.activityId || 0,
              taskId: activity.taskId || taskId,
              moduleName: activity.moduleName || '',
              recordId: activity.recordId || undefined,
              actionType: activity.actionType || '',
              actionBy: employeeName || activity.actionBy || '',
              actionDate: activity.actionDate || new Date().toISOString(),
              fieldName: activity.fieldName || undefined,
              oldValue: activity.oldValue || undefined,
              newValue: activity.newValue || undefined,
              description: activity.description || ''
            };
          });
          console.log('Task activity loaded (direct array):', this.activityLogs.length, 'activities');
        }
      },
      error: (error: any) => {
        console.error('Error loading task activity:', error);
        // Keep empty array if API fails
        this.activityLogs = [];
      }
    });
  }

  // Convert minutes to HH:MM format
  private minutesToTimeFormat(minutes: number): string {
    if (!minutes || minutes < 0) return '00:00';
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }

  // Load Task Categories from API
  loadTaskCategories(): void {
    // Get user ID from session/localStorage
    const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
    const userId = currentUser.empId || currentUser.employeeId || '1';
    
    this.api.getUserTaskCategories(userId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          // Map API response to TaskCategory interface with sequenceNumber
          this.favouriteList = (response.data.favouriteList || []).map((cat: any) => {
            const estimatedMinutes = cat.eSTIMATEDHOURS || cat.estimatedHours || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'Y',
              isEditing: false
            };
          });
          
          this.departmentList = (response.data.departmentList || []).map((cat: any) => {
            const estimatedMinutes = cat.eSTIMATEDHOURS || cat.estimatedHours || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'N',
              isEditing: false
            };
          });
          
          this.allDepartmentList = (response.data.allDepartmentList || []).map((cat: any) => {
            const estimatedMinutes = cat.eSTIMATEDHOURS || cat.estimatedHours || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'N',
              isEditing: false
            };
          });
          
          this.taskCategories = [...this.allDepartmentList];
          console.log('Task Categories loaded for user:', userId, 
            'Favorites:', this.favouriteList.length, 
            'Department:', this.departmentList.length, 
            'All:', this.allDepartmentList.length);
          
          // Debug: Log first category to see structure
          if (this.allDepartmentList.length > 0) {
            console.log('Sample category with timeDisplay:', this.allDepartmentList[0]);
          }
        } else if (response && response.data) {
          // Handle direct data response
          this.favouriteList = (response.data.favouriteList || []).map((cat: any) => {
            const estimatedMinutes = cat.eSTIMATEDHOURS || cat.estimatedHours || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'Y',
              isEditing: false
            };
          });
          
          this.departmentList = (response.data.departmentList || []).map((cat: any) => {
            const estimatedMinutes = cat.eSTIMATEDHOURS || cat.estimatedHours || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'N',
              isEditing: false
            };
          });
          
          this.allDepartmentList = (response.data.allDepartmentList || []).map((cat: any) => {
            const estimatedMinutes = cat.eSTIMATEDHOURS || cat.estimatedHours || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'N',
              isEditing: false
            };
          });
          
          this.taskCategories = [...this.allDepartmentList];
          console.log('Task Categories loaded (direct data) for user:', userId, this.allDepartmentList.length);
          
          // Debug: Log first category to see structure
          if (this.allDepartmentList.length > 0) {
            console.log('Sample category with timeDisplay:', this.allDepartmentList[0]);
          }
        }
      },
      error: (error: any) => {
        console.error('Error loading task categories:', error);
        // Keep empty lists if API fails
      }
    });
  }

  // Load Department List from API for filter dropdown
  loadDepartmentList(): void {
    this.api.getDepartmentList().subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.departmentMasterList = response.data.map((dept: any) => ({
            departmentId: dept.departmentId || dept.DepartmentId || 0,
            deptCode: dept.deptCode || dept.DeptCode || '',
            deptName: dept.deptName || dept.DeptName || 'Unknown',
            status: dept.status || dept.Status || 'Y',
            createdBy: dept.createdBy || dept.CreatedBy || '',
            createdOn: dept.createdOn || dept.CreatedOn || ''
          }));
          console.log('Department List loaded for filter:', this.departmentMasterList.length, 'departments');
        } else if (response && Array.isArray(response)) {
          // Handle direct array response
          this.departmentMasterList = response.map((dept: any) => ({
            departmentId: dept.departmentId || dept.DepartmentId || 0,
            deptCode: dept.deptCode || dept.DeptCode || '',
            deptName: dept.deptName || dept.DeptName || 'Unknown',
            status: dept.status || dept.Status || 'Y',
            createdBy: dept.createdBy || dept.CreatedBy || '',
            createdOn: dept.createdOn || dept.CreatedOn || ''
          }));
          console.log('Department List loaded (direct array):', this.departmentMasterList.length, 'departments');
        } else if (response && response.data && Array.isArray(response.data)) {
          // Handle response.data as array
          this.departmentMasterList = response.data.map((dept: any) => ({
            departmentId: dept.departmentId || dept.DepartmentId || 0,
            deptCode: dept.deptCode || dept.DeptCode || '',
            deptName: dept.deptName || dept.DeptName || 'Unknown',
            status: dept.status || dept.Status || 'Y',
            createdBy: dept.createdBy || dept.CreatedBy || '',
            createdOn: dept.createdOn || dept.CreatedOn || ''
          }));
          console.log('Department List loaded (response.data array):', this.departmentMasterList.length, 'departments');
        }
      },
      error: (error: any) => {
        console.error('Error loading department list:', error);
        // Keep empty list if API fails
      }
    });
  }

  // Load Active Tasks from API
  loadActiveTasks(): void {
    // Get user ID from session/localStorage
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '1';
    
    this.api.getActiveTaskList(userId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          const data = response.data;
          
          // Update stats from API
          this.todayTotalHours = data.todayTotalHours || 0;
          this.lastPunchTime = data.lastPunchTime || '';
          
          // Format times for display
          this.punchedHours = this.formatMinutesToTime(this.todayTotalHours);
          this.runningTime = this.formatMinutesToTime(this.todayTotalHours);
          
          // Update travel time and break time from API (values in minutes)
          // API response uses 'travelTimeTacken' and 'breakTimeTacken' (typo in property name)
          const travelTimeTaken = data.travelTimeTacken || data.travelTimeTaken || 0;
          const breakTimeTaken = data.breakTimeTacken || data.breakTimeTaken || 0;
          this.travelTime = this.formatMinutesToTime(travelTimeTaken);
          this.breakTime = this.formatMinutesToTime(breakTimeTaken);

          // Weekly chart
          this.weeklyHours = data.weeklyHours || [];
          this.avgDailyHours = data.avgDailyHours || 0;

          // Update break info from API
          this.breakStatus = data.breakStatus || 'NONE';
          this.breakReason = data.breakReason || null;
          this.breakRemarks = data.breakRemarks || '';
          this.breakId = data.breakId || null;

          // Set selected break type based on breakReason
          if (this.breakReason) {
            const reasonLower = this.breakReason.toLowerCase();
            if (reasonLower.includes('lunch')) {
              this.selectedBreakType = 'lunch';
            } else if (reasonLower.includes('travel')) {
              this.selectedBreakType = 'travel';
            } else if (reasonLower.includes('quick')) {
              this.selectedBreakType = 'quick';
            }
          }
          
          // Initialize break timer from API data
          this.initializeBreakTimerFromAPI(data.breakStart);
          
          // Update myTasksList from API
          this.myTasksList = data.myTasks || [];
          this.assignedByMeList = data.assignedByMe || [];
          
          // Update task counts
          this.updateMyTasksCount();
          this.assignedToOthersCount = this.assignedByMeList.length;
          this.updateScheduledTasksCount();
          
          // Update pagination based on actual data
          this.totalTasks = this.tasks.length;
          this.currentPageTasks = this.tasks.length;
          this.totalPages = Math.ceil(this.totalTasks / 10) || 1;
          
          // Convert ActiveTaskDto to Task format for display
          this.tasks = this.convertActiveTasksToTasks([...this.myTasksList, ...this.assignedByMeList]);
          
          // Preserve original order from API - do not reorder on status change
          
          // Find and set the active task - ONLY from MY TASKS list (not from Assigned to Others)
          // Priority: RUNNING > PAUSED > CLOSED > Any task from My Tasks > None
          const myTasksOnly = this.convertActiveTasksToTasks(this.myTasksList);
          const runningTask = myTasksOnly.find(t => t.status === 'RUNNING');
          if (runningTask) {
            this.activeTask = runningTask;
            this.hasActiveTask = true;
            console.log('Active RUNNING task found in MY TASKS:', runningTask.title || runningTask.category);
            // Start the timer for the running task
            this.startActiveTaskTimer();
          } else {
            // No running task found, stop the timer interval
            if (this.activeTaskTimerInterval) {
              clearInterval(this.activeTaskTimerInterval);
              this.activeTaskTimerInterval = null;
            }
            
            const pausedTask = myTasksOnly.find(t => t.status === 'PAUSED');
            if (pausedTask) {
              this.activeTask = pausedTask;
              this.hasActiveTask = true;
              console.log('Active PAUSED task found in MY TASKS:', pausedTask.title || pausedTask.category);
              
              // Initialize timer display with today's logged hours for paused task
              const taskData = this.myTasksList.find(t => t.taskId === pausedTask.id);
              if (taskData && taskData.todayLoggedHours) {
                this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
                this.updateActiveTaskTimerDisplay();
                console.log('Paused task timer initialized:', this.activeTaskTimer);
              }
            } else {
              const closedTask = myTasksOnly.find(t => t.status === 'CLOSED');
              if (closedTask) {
                this.activeTask = closedTask;
                this.hasActiveTask = true;
                console.log('Active CLOSED task found in MY TASKS:', closedTask.title || closedTask.category);
                
                // Initialize timer display with today's logged hours for closed task
                const taskData = this.myTasksList.find(t => t.taskId === closedTask.id);
                if (taskData && taskData.todayLoggedHours) {
                  this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
                  this.updateActiveTaskTimerDisplay();
                  console.log('Closed task timer initialized:', this.activeTaskTimer);
                }
              } else if (myTasksOnly.length > 0) {
                this.activeTask = myTasksOnly[0];
                this.hasActiveTask = true;
                console.log('Showing first available task from MY TASKS:', this.activeTask.title || this.activeTask.category);
                
                // Initialize timer display with today's logged hours
                const taskData = this.myTasksList.find(t => t.taskId === this.activeTask?.id);
                if (taskData && taskData.todayLoggedHours) {
                  this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
                  this.updateActiveTaskTimerDisplay();
                  console.log('First task timer initialized:', this.activeTaskTimer);
                }
              } else {
                this.activeTask = null;
                this.hasActiveTask = false;
                console.log('No tasks found in MY TASKS list');
              }
            }
          }
          
          console.log('Active tasks loaded:', 
            'My Tasks:', this.myTasksList.length, 
            'Assigned By Me:', this.assignedByMeList.length,
            'Break Status:', this.breakStatus,
            'Break Reason:', this.breakReason,
            'Break Id:', this.breakId,
            'Has Active Task:', this.hasActiveTask);
        } else if (response && response.data) {
          // Handle direct data response
          const data = response.data;
          
          // Update stats from API
          this.todayTotalHours = data.todayTotalHours || 0;
          this.lastPunchTime = data.lastPunchTime || '';
          
          // Format times for display
          this.punchedHours = this.formatMinutesToTime(this.todayTotalHours);
          this.runningTime = this.formatMinutesToTime(this.todayTotalHours);
          
          // Update travel time and break time from API (values in minutes)
          // API response uses 'travelTimeTacken' and 'breakTimeTacken' (typo in property name)
          const travelTimeTaken = data.travelTimeTacken || data.travelTimeTaken || 0;
          const breakTimeTaken = data.breakTimeTacken || data.breakTimeTaken || 0;
          this.travelTime = this.formatMinutesToTime(travelTimeTaken);
          this.breakTime = this.formatMinutesToTime(breakTimeTaken);

          // Weekly chart
          this.weeklyHours = data.weeklyHours || [];
          this.avgDailyHours = data.avgDailyHours || 0;

          // Update break info from API
          this.breakStatus = data.breakStatus || 'NONE';
          this.breakReason = data.breakReason || null;
          this.breakRemarks = data.breakRemarks || '';
          this.breakId = data.breakId || null;

          // Set selected break type based on breakReason
          if (this.breakReason) {
            const reasonLower = this.breakReason.toLowerCase();
            if (reasonLower.includes('lunch')) {
              this.selectedBreakType = 'lunch';
            } else if (reasonLower.includes('travel')) {
              this.selectedBreakType = 'travel';
            } else if (reasonLower.includes('quick')) {
              this.selectedBreakType = 'quick';
            }
          }
          
          // Initialize break timer from API data
          this.initializeBreakTimerFromAPI(data.breakStart);
          
          // Update task lists from API
          this.myTasksList = data.myTasks || [];
          this.assignedByMeList = data.assignedByMe || [];
          
          // Update task counts
          this.updateMyTasksCount();
          this.assignedToOthersCount = this.assignedByMeList.length;
          this.updateScheduledTasksCount();
          
          // Update pagination based on actual data
          this.totalTasks = this.tasks.length;
          this.currentPageTasks = this.tasks.length;
          this.totalPages = Math.ceil(this.totalTasks / 10) || 1;
          
          // Convert ActiveTaskDto to Task format for display
          this.tasks = this.convertActiveTasksToTasks([...this.myTasksList, ...this.assignedByMeList]);
          
          // Preserve original order from API - do not reorder on status change
          
          // Find and set the active task - ONLY from MY TASKS list (not from Assigned to Others)
          // Priority: RUNNING > PAUSED > CLOSED > Any task from My Tasks > None
          const myTasksOnly = this.convertActiveTasksToTasks(this.myTasksList);
          const runningTask = myTasksOnly.find(t => t.status === 'RUNNING');
          if (runningTask) {
            this.activeTask = runningTask;
            this.hasActiveTask = true;
            console.log('Active RUNNING task found in MY TASKS:', runningTask.title || runningTask.category);
            // Start the timer for the running task
            this.startActiveTaskTimer();
          } else {
            // No running task found, stop the timer interval
            if (this.activeTaskTimerInterval) {
              clearInterval(this.activeTaskTimerInterval);
              this.activeTaskTimerInterval = null;
            }
            
            const pausedTask = myTasksOnly.find(t => t.status === 'PAUSED');
            if (pausedTask) {
              this.activeTask = pausedTask;
              this.hasActiveTask = true;
              console.log('Active PAUSED task found in MY TASKS:', pausedTask.title || pausedTask.category);
              
              // Initialize timer display with today's logged hours for paused task
              const taskData = this.myTasksList.find(t => t.taskId === pausedTask.id);
              if (taskData && taskData.todayLoggedHours) {
                this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
                this.updateActiveTaskTimerDisplay();
                console.log('Paused task timer initialized:', this.activeTaskTimer);
              }
            } else {
              const closedTask = myTasksOnly.find(t => t.status === 'CLOSED');
              if (closedTask) {
                this.activeTask = closedTask;
                this.hasActiveTask = true;
                console.log('Active CLOSED task found in MY TASKS:', closedTask.title || closedTask.category);
                
                // Initialize timer display with today's logged hours for closed task
                const taskData = this.myTasksList.find(t => t.taskId === closedTask.id);
                if (taskData && taskData.todayLoggedHours) {
                  this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
                  this.updateActiveTaskTimerDisplay();
                  console.log('Closed task timer initialized:', this.activeTaskTimer);
                }
              } else if (myTasksOnly.length > 0) {
                this.activeTask = myTasksOnly[0];
                this.hasActiveTask = true;
                console.log('Showing first available task from MY TASKS:', this.activeTask.title || this.activeTask.category);
                
                // Initialize timer display with today's logged hours
                const taskData = this.myTasksList.find(t => t.taskId === this.activeTask?.id);
                if (taskData && taskData.todayLoggedHours) {
                  this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
                  this.updateActiveTaskTimerDisplay();
                  console.log('First task timer initialized:', this.activeTaskTimer);
                }
              } else {
                this.activeTask = null;
                this.hasActiveTask = false;
                console.log('No tasks found in MY TASKS list');
              }
            }
          }
          
          console.log('Active tasks loaded (direct response):',
            'My Tasks:', this.myTasksList.length,
            'Assigned By Me:', this.assignedByMeList.length,
            'Has Active Task:', this.hasActiveTask);
        }

        // If we arrived here from a notification link (?taskId=...), open that task now
        this.handlePendingTaskOpen();
      },
      error: (error: any) => {
        console.error('Error loading active tasks:', error);
        // Keep existing data if API fails
      }
    });
  }

  // Task id requested via ?taskId= query param (from an assignment notification)
  private pendingOpenTaskId: number = 0;

  // Open the task requested by a notification link, once the task list has loaded
  private handlePendingTaskOpen(): void {
    if (!this.pendingOpenTaskId) return;

    const targetId = this.pendingOpenTaskId;
    this.pendingOpenTaskId = 0; // consume so it doesn't re-trigger on next refresh

    // Try to find the task in the loaded list (user is an assignee)
    const match = this.tasks.find(t => t.id === targetId);

    if (match) {
      // Task is in the user's own list — open in editable mode
      this.activeTab = 'MY TASKS';
      this.openTaskDetailsModal(match);
    } else {
      // Task is NOT in the user's list (user was only mentioned, not assigned).
      // Open the modal directly by taskId so they can still view it.
      const currentUser = this.sessionService.getCurrentUser();
      const userId = currentUser?.empId || currentUser?.employeeId || '';
      this.selectedTaskIdForModal = targetId;
      this.selectedUserIdForModal = userId;
      this.selectedCategoryIdForModal = 0;
      this.isTaskModalViewOnly = true; // view-only since user is not an assignee
      this.showTaskDetailsModal = true;
      document.body.style.overflow = 'hidden';
    }
  }

  // Convert ActiveTaskDto to Task interface for display
  convertActiveTasksToTasks(activeTasks: ActiveTaskDto[]): Task[] {
    // console.log('Converting active tasks to display format. Total tasks:', activeTasks.length);
    
    return activeTasks.map((task, index) => {
      // Use API status directly
      
      // Determine assignee name - use assignedByName (who created/assigned the task)
      const assigneeName = task.assignedByName || task.assigneeName || '';
      const assigneeId = task.assignedById || task.assigneeId || '';
      const assigneeImage = task.assignedByImageBase64 || task.assigneeImageBase64 || undefined;
      
      // Log first 3 tasks for debugging
      if (index < 3) {
        // console.log(`Task ${index + 1}:`, {
        //   taskId: task.taskId,
        //   title: task.taskTitle,
        //   apiStatus: task.status,
        //   mappedstatus: task.status as any,
        //   category: task.taskCategory,
        //   assignedById: task.assignedById,
        //   assignedByName: task.assignedByName,
        //   assigneeId: task.assigneeId,
        //   assigneeName: task.assigneeName,
        //   finalAssignee: assigneeName
        // });
      }
      
      return {
        id: task.taskId,
        title: task.taskTitle || '',
        description: task.description || '',
        status: task.status as any,
        category: task.taskCategory || 'General',
        categoryId: (task as any).categoryId || (task as any).taskCategoryId || 0,
        loggedHours: this.formatMinutesToTime(task.todayLoggedHours),
        totalHours: this.formatMinutesToTime(task.totalLoggedHours),
        startDate: task.startDate ? this.formatDateForInput(task.startDate) : '',
        assignee: assigneeName || 'Unassigned',
        assigneeId: assigneeId,
        assigneeImage: assigneeImage,
        assignees: task.assignees || [],
        progress: task.progress || 0,
        isFavorite: false
      };
    });
  }

  // Map API status to Task status
  mapApiStatusToTaskStatus(apiStatus: string): 'NOT STARTED' | 'IN PROGRESS' | 'COMPLETED' | 'PENDING' | 'ON HOLD' {
    if (!apiStatus) {
      console.warn('Empty status received from API, defaulting to NOT STARTED');
      return 'NOT STARTED';
    }
    
    const normalizedStatus = apiStatus.toUpperCase().trim();
    
    const statusMap: { [key: string]: 'NOT STARTED' | 'IN PROGRESS' | 'COMPLETED' | 'PENDING' | 'ON HOLD' } = {
      'NOT STARTED': 'NOT STARTED',
      'NOTSTARTED': 'NOT STARTED',
      'NOT_STARTED': 'NOT STARTED',
      'IN PROGRESS': 'IN PROGRESS',
      'INPROGRESS': 'IN PROGRESS',
      'IN_PROGRESS': 'IN PROGRESS',
      'PROGRESS': 'IN PROGRESS',
      'RUNNING': 'IN PROGRESS',
      'STARTED': 'IN PROGRESS',
      'COMPLETED': 'COMPLETED',
      'COMPLETE': 'COMPLETED',
      'PENDING': 'PENDING',
      'PAUSED': 'PENDING',
      'PAUSE': 'PENDING',
      'ON HOLD': 'ON HOLD',
      'ONHOLD': 'ON HOLD',
      'ON_HOLD': 'ON HOLD',
      'HOLD': 'ON HOLD',
      'CLOSED': 'COMPLETED',
      'STOPPED': 'NOT STARTED',
      'STOP': 'NOT STARTED'
    };
    
    const mappedStatus = statusMap[normalizedStatus];
    
    if (!mappedStatus) {
      console.warn(`Unknown status received from API: "${apiStatus}", defaulting to NOT STARTED`);
      return 'NOT STARTED';
    }
    
    console.log(`Status mapping: "${apiStatus}" -> "${mappedStatus}"`);
    return mappedStatus;
  }

  // Assignee Searchable Dropdown Methods
  showAssigneeDropdown(): void {
    this.isAssigneeDropdownVisible = true;
  }

  hideAssigneeDropdown(): void {
    setTimeout(() => {
      this.isAssigneeDropdownVisible = false;
    }, 200);
  }

  onAssigneeSearchInputChange(event: any): void {
    this.assigneeSearchTerm = event.target?.value || '';
  }

  getFilteredAssignees(): any[] {
    const list = this.employeeMasterList || [];
    if (!this.assigneeSearchTerm || this.assigneeSearchTerm.trim() === '') {
      return list;
    }

    const searchLower = this.assigneeSearchTerm.toLowerCase().trim();
    return list.filter((employee: any) => {
      const description = (employee.description || '').toLowerCase();
      const idValue = (employee.idValue || '').toLowerCase();
      return description.includes(searchLower) || idValue.includes(searchLower);
    });
  }

  selectAssignee(employee: any): void {
    this.selectedAssigneeId = employee.idValue || '';
    this.assigneeSearchTerm = '';
    this.isAssigneeDropdownVisible = false;
  }

  isAssigneeSelected(employee: any): boolean {
    return this.selectedAssigneeId === employee.idValue;
  }

  getAssigneeDisplayName(): string {
    if (!this.selectedAssigneeId) {
      // If no selection and list is loaded, show first employee as default
      if (this.employeeMasterList.length > 0) {
        return this.employeeMasterList[0].description || 'Select assignee...';
      }
      return 'Select assignee...';
    }
    const selected = this.employeeMasterList.find(emp => emp.idValue === this.selectedAssigneeId);
    return selected ? selected.description : 'Select assignee...';
  }

  // Get employee name by ID for display
  getEmployeeName(employeeId: string): string {
    const emp = this.employeeMasterList.find(e => e.idValue === employeeId);
    return emp ? emp.description : employeeId;
  }

  // Multi-Select Assignee Methods
  toggleAssigneeSelection(employeeId: string): void {
    const index = this.newTask.assignees.indexOf(employeeId);
    if (index > -1) {
      // Remove if already selected
      this.newTask.assignees.splice(index, 1);
    } else {
      // Add if not selected
      this.newTask.assignees.push(employeeId);
    }
    console.log('Selected assignees:', this.newTask.assignees);
  }

  isAssigneeSelectedInMulti(employeeId: string): boolean {
    return this.newTask.assignees.includes(employeeId);
  }

  getSelectedAssigneesDisplay(): string {
    if (this.newTask.assignees.length === 0) {
      return 'Select assignees...';
    }
    if (this.newTask.assignees.length === 1) {
      const emp = this.employeeMasterList.find(e => e.idValue === this.newTask.assignees[0]);
      return emp ? emp.description : '1 selected';
    }
    return `${this.newTask.assignees.length} assignees selected`;
  }

  removeAssignee(employeeId: string): void {
    const index = this.newTask.assignees.indexOf(employeeId);
    if (index > -1) {
      this.newTask.assignees.splice(index, 1);
    }
  }

  // Project Searchable Dropdown Methods
  showProjectDropdown(): void {
    this.isProjectDropdownVisible = true;
  }

  hideProjectDropdown(): void {
    setTimeout(() => {
      this.isProjectDropdownVisible = false;
    }, 200);
  }

  onProjectSearchInputChange(event: any): void {
    this.projectSearchTerm = event.target?.value || '';
  }

  getFilteredProjects(): any[] {
    const list = this.projectsList || [];
    if (!this.projectSearchTerm || this.projectSearchTerm.trim() === '') {
      return list;
    }

    const searchLower = this.projectSearchTerm.toLowerCase().trim();
    return list.filter((project: any) => {
      const projectName = (project.projectName || '').toLowerCase();
      const projectId = (project.projectId || '').toString().toLowerCase();
      return projectName.includes(searchLower) || projectId.includes(searchLower);
    });
  }

  selectProject(project: any): void {
    this.selectedProjectId = project.projectId ? project.projectId.toString() : '';
    this.projectSearchTerm = '';
    this.isProjectDropdownVisible = false;
  }

  isProjectSelected(project: any): boolean {
    return this.selectedProjectId === project.projectId?.toString();
  }

  getProjectDisplayName(): string {
    if (!this.selectedProjectId) {
      // If no selection and list is loaded, show first project as default
      if (this.projectsList.length > 0) {
        return this.projectsList[0].projectName || 'Select project...';
      }
      return 'Select project...';
    }
    const selected = this.projectsList.find(proj => proj.projectId?.toString() === this.selectedProjectId);
    return selected ? selected.projectName : 'Select project...';
  }

  // Set logged-in user as default assignee
  setLoggedInUserAsDefaultAssignee(): void {
    const currentUser = this.authService.getUser();

    if (currentUser && this.employeeMasterList.length > 0) {
      // Try to find the logged-in user in the employee master list
      // Check various possible field names for employee ID
      const userEmployeeId = currentUser.empId ||
        currentUser.employeeId ||
        currentUser.idValue ||
        currentUser.id ||
        currentUser.EmpId ||
        currentUser.EmployeeId;

      if (userEmployeeId) {
        // Find the employee in the list
        const loggedInEmployee = this.employeeMasterList.find(emp =>
          emp.idValue === userEmployeeId ||
          emp.idValue === String(userEmployeeId)
        );

        if (loggedInEmployee) {
          this.selectedAssigneeId = loggedInEmployee.idValue;
          console.log('Default assignee set to logged-in user:', loggedInEmployee.description);
        } else {
          console.log('Logged-in user not found in employee master list. User ID:', userEmployeeId);
        }
      } else {
        console.log('Could not determine employee ID from current user:', currentUser);
      }
    }
  }

  initializeDetailedSubtasks() {
    this.detailedSubtasks = [
      {
        id: 1,
        name: 'Database Schema Migration',
        completed: true,
        estimatedHours: 4,
        isRunning: false,
        timeSpent: 0,
        totalLoggedTime: 4.33
      },
      {
        id: 2,
        name: 'Implement PKCE logic for Mobile Flow',
        completed: false,
        estimatedHours: 6,
        isRunning: true,
        timeSpent: 0,
        startTime: new Date(),
        totalLoggedTime: 2.25
      }
    ];
  }

  setActiveTab(tab: string) {
    this.activeTab = tab;
    // the values (e.g. assigned by vs assigned to) differ per tab, so column filters start fresh; the sort stays
    this.clearColFilters();
    this.closeColFilter();
  }

  // Update the count of scheduled tasks (future dates with NOT STARTED status)
  updateScheduledTasksCount(): void {
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Set to start of today
    
    this.scheduledTasksCount = this.myTasksList.filter(task => {
      if (task.status !== 'NOT STARTED') return false;
      
      if (task.startDate) {
        const taskStartDate = new Date(task.startDate);
        taskStartDate.setHours(0, 0, 0, 0); // Set to start of task date
        return taskStartDate > today; // Task starts in the future
      }
      return false;
    }).length;
  }

  // Update the count of current tasks (today or past dates, excluding scheduled future tasks)
  updateMyTasksCount(): void {
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Set to start of today
    
    this.myTasksCount = this.myTasksList.filter(task => {
      // Include tasks that are NOT scheduled for future dates
      if (task.startDate) {
        const taskStartDate = new Date(task.startDate);
        taskStartDate.setHours(0, 0, 0, 0); // Set to start of task date
        return taskStartDate <= today; // Task starts today or in the past
      }
      return true; // Include tasks without start date
    }).length;
  }

  getFilteredTasks(): Task[] {
    return this.applyTableView(this.getTabTasks());
  }

  // Tasks of the active tab after the search box — the base the column filters work on
  getTabTasks(): Task[] {
    // First filter by active tab
    let tasksToFilter: Task[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Set to start of today
    
    if (this.activeTab === 'MY TASKS') {
      // Convert myTasksList to Task format and filter out future scheduled tasks
      const allMyTasks = this.convertActiveTasksToTasks(this.myTasksList);
      tasksToFilter = allMyTasks.filter(task => {
        // Only show tasks that are NOT scheduled for future dates
        if (task.startDate) {
          const taskStartDate = new Date(task.startDate);
          taskStartDate.setHours(0, 0, 0, 0); // Set to start of task date
          return taskStartDate <= today; // Task starts today or in the past
        }
        return true; // Include tasks without start date
      });
    } else if (this.activeTab === 'ASSIGNED TO OTHERS') {
      // Convert assignedByMeList to Task format (no date filtering for assigned tasks)
      tasksToFilter = this.convertActiveTasksToTasks(this.assignedByMeList);
    } else if (this.activeTab === 'SCHEDULED TASKS') {
      // Filter tasks that are scheduled for future dates and not started
      const allMyTasks = this.convertActiveTasksToTasks(this.myTasksList);
      
      tasksToFilter = allMyTasks.filter(task => {
        if (task.status !== 'NOT STARTED') return false;
        
        if (task.startDate) {
          const taskStartDate = new Date(task.startDate);
          taskStartDate.setHours(0, 0, 0, 0); // Set to start of task date
          return taskStartDate > today; // Task starts in the future
        }
        return false;
      });
    } else {
      // Fallback to all tasks
      tasksToFilter = this.tasks;
    }
    
    // Apply search filter if search term exists
    if (this.searchTerm) {
      tasksToFilter = tasksToFilter.filter(task =>
        task.title.toLowerCase().includes(this.searchTerm.toLowerCase()) ||
        task.description.toLowerCase().includes(this.searchTerm.toLowerCase()) ||
        task.category.toLowerCase().includes(this.searchTerm.toLowerCase())
      );
    }

    return tasksToFilter;
  }

  // ── Table sort & column filters ─────────────────────────────────────────
  // Front-end only: works on the tasks already loaded for the tab, nothing is sent to the API.

  readonly tableCols: TaskTableCol[] = [
    { key: 'category',   label: 'TASK CATEGORY', kind: 'list' },
    { key: 'title',      label: 'TASK TITLE',    kind: 'text' },
    { key: 'start-date', label: 'START DATE',    kind: 'date' },
    { key: 'assignee',   label: 'ASSIGNED BY',   kind: 'list' },
    { key: 'logged',     label: 'LOG TIME',      kind: 'list' },
    { key: 'total',      label: 'TOTAL HOURS',   kind: 'list' },
    { key: 'progress',   label: 'PROGRESS',      kind: 'list' },
    { key: 'status',     label: 'STATUS',        kind: 'list' }
  ];
  sortCol: TaskColKey | null = null;
  sortDir: 'asc' | 'desc' = 'asc';
  colFilters: Partial<Record<TaskColKey, string[]>> = {};   // a missing key = everything ticked
  titleFilter = '';
  dateFrom = '';
  dateTo = '';
  openFilterCol: TaskColKey | null = null;
  filterPopPos = { top: 0, left: 0, above: false, maxHeight: 440 };
  filterOptionSearch = '';

  // Column filters, then the usual order (AUTO CLOSED, RUNNING, …), then the chosen column sort on top of it
  applyTableView(base: Task[]): Task[] {
    const rows = this.applyColFilters(base);
    this.sortTasksByPriority(rows);
    if (this.sortCol) this.sortByColumn(rows, this.sortCol);
    return rows;
  }

  headerLabel(col: TaskTableCol): string {
    if (col.key === 'assignee') return this.activeTab === 'ASSIGNED TO OTHERS' ? 'ASSIGNED TO' : 'ASSIGNED BY';
    return col.label;
  }

  colLabel(key: TaskColKey): string {
    switch (key) {
      case 'category':   return 'Category';
      case 'title':      return 'Title';
      case 'start-date': return 'Start date';
      case 'assignee':   return this.activeTab === 'ASSIGNED TO OTHERS' ? 'Assigned to' : 'Assigned by';
      case 'logged':     return 'Log time';
      case 'total':      return 'Total hours';
      case 'progress':   return 'Progress';
      default:           return 'Status';
    }
  }

  colKind(key: TaskColKey): TaskTableCol['kind'] {
    return this.tableCols.find(c => c.key === key)?.kind || 'list';
  }

  sortWords(key: TaskColKey): { asc: string; desc: string; ascIcon: string; descIcon: string } {
    switch (key) {
      case 'start-date': return { asc: 'Oldest first', desc: 'Newest first', ascIcon: 'fa-arrow-up-1-9', descIcon: 'fa-arrow-down-9-1' };
      case 'logged':
      case 'total':
      case 'progress':   return { asc: 'Low to high', desc: 'High to low', ascIcon: 'fa-arrow-up-1-9', descIcon: 'fa-arrow-down-9-1' };
      case 'status':     return { asc: 'Status order', desc: 'Reverse order', ascIcon: 'fa-arrow-up-short-wide', descIcon: 'fa-arrow-down-wide-short' };
      default:           return { asc: 'A to Z', desc: 'Z to A', ascIcon: 'fa-arrow-up-a-z', descIcon: 'fa-arrow-down-z-a' };
    }
  }

  // Header click: ascending → descending → back to the normal order
  toggleSort(key: TaskColKey): void {
    if (this.sortCol !== key) { this.sortCol = key; this.sortDir = 'asc'; }
    else if (this.sortDir === 'asc') this.sortDir = 'desc';
    else this.sortCol = null;
  }

  setSort(key: TaskColKey, dir: 'asc' | 'desc'): void {
    if (this.sortCol === key && this.sortDir === dir) { this.sortCol = null; return; }   // clicking the chosen one again turns it off
    this.sortCol = key;
    this.sortDir = dir;
  }

  sortIcon(key: TaskColKey): string {
    if (this.sortCol !== key) return 'fa-sort';
    // full arrows: fa-sort-up/-down are half glyphs that sit off-centre in the button
    return this.sortDir === 'asc' ? 'fa-arrow-up' : 'fa-arrow-down';
  }

  isColFiltered(key: TaskColKey): boolean {
    if (key === 'title') return !!this.titleFilter.trim();
    if (key === 'start-date') return !!(this.dateFrom || this.dateTo);
    return !!this.colFilters[key];
  }

  get hasColFilters(): boolean {
    return this.tableCols.some(c => this.isColFiltered(c.key));
  }

  // The value(s) a task shows in a list column — a task assigned to several people has several
  private colValues(t: Task, key: TaskColKey): string[] {
    switch (key) {
      case 'category': return [t.category || 'General'];
      case 'assignee': return t.assignees && t.assignees.length ? t.assignees.map(a => a.name || 'Unassigned') : [t.assignee || 'Unassigned'];
      case 'status':   return [t.status];
      case 'progress': return [this.progressBand(t.progress)];
      case 'logged':   return [this.hoursBand(t.loggedHours)];
      case 'total':    return [this.hoursBand(t.totalHours)];
      default:         return [];
    }
  }

  private progressBand(p: number): string {
    const v = Math.round(p || 0);
    if (v <= 0) return PROGRESS_BANDS[0];
    if (v >= 100) return PROGRESS_BANDS[5];
    return PROGRESS_BANDS[Math.min(4, Math.ceil(v / 25))];
  }

  private hoursBand(hhmm: string): string {
    const m = this.hmToMinutes(hhmm);
    if (m <= 0) return HOURS_BANDS[0];
    if (m < 60) return HOURS_BANDS[1];
    if (m < 240) return HOURS_BANDS[2];
    if (m < 480) return HOURS_BANDS[3];
    return HOURS_BANDS[4];
  }

  private hmToMinutes(hhmm: string): number {
    const m = /^(\d+):(\d{1,2})/.exec(hhmm || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  }

  // Every value of a column in the tab, in a sensible order (bands and statuses in their own order, the rest A–Z)
  private distinctColValues(base: Task[], key: TaskColKey): string[] {
    const set = new Set<string>();
    base.forEach(t => this.colValues(t, key).forEach(v => set.add(v)));
    const values = [...set];
    const order = key === 'progress' ? PROGRESS_BANDS
      : (key === 'logged' || key === 'total') ? HOURS_BANDS
      : key === 'status' ? TASK_STATUS_ORDER : null;
    if (order) {
      const rank = (v: string) => { const i = order.indexOf(v); return i < 0 ? 99 : i; };
      return values.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    }
    return values.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }

  // Options for a list filter; the count is how many tasks have that value once the OTHER filters are applied
  filterOptions(base: Task[], key: TaskColKey): { value: string; count: number }[] {
    const counts = new Map<string, number>();
    this.applyColFilters(base, key).forEach(t => this.colValues(t, key).forEach(v => counts.set(v, (counts.get(v) || 0) + 1)));
    const q = this.filterOptionSearch.trim().toLowerCase();
    return this.distinctColValues(base, key)
      .filter(v => !q || v.toLowerCase().includes(q))
      .map(v => ({ value: v, count: counts.get(v) || 0 }));
  }

  distinctCount(base: Task[], key: TaskColKey): number {
    return this.distinctColValues(base, key).length;
  }

  private applyColFilters(list: Task[], except?: TaskColKey): Task[] {
    const title = this.titleFilter.trim().toLowerCase();
    const listKeys = (Object.keys(this.colFilters) as TaskColKey[]).filter(k => k !== except);
    return list.filter(t => {
      if (except !== 'title' && title && !`${t.title} ${t.description}`.toLowerCase().includes(title)) return false;
      if (except !== 'start-date' && (this.dateFrom || this.dateTo)) {
        const d = (t.startDate || '').slice(0, 10);
        if (!d || (this.dateFrom && d < this.dateFrom) || (this.dateTo && d > this.dateTo)) return false;
      }
      for (const key of listKeys) {
        const picked = this.colFilters[key]!;
        if (!this.colValues(t, key).some(v => picked.includes(v))) return false;
      }
      return true;
    });
  }

  private sortValue(t: Task, key: TaskColKey): string | number {
    switch (key) {
      case 'category':   return t.category || '';
      case 'title':      return t.title || '';
      case 'start-date': return t.startDate || '';
      case 'assignee':   return this.colValues(t, 'assignee').join(', ');
      case 'logged':     return this.hmToMinutes(t.loggedHours);
      case 'total':      return this.hmToMinutes(t.totalHours);
      case 'progress':   return t.progress || 0;
      default: {
        const i = TASK_STATUS_ORDER.indexOf(t.status);
        return i < 0 ? 99 : i;
      }
    }
  }

  // Stable, so rows that tie keep the usual order; blanks (no date, no title) go last either way
  private sortByColumn(rows: Task[], key: TaskColKey): void {
    const dir = this.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      const x = this.sortValue(a, key);
      const y = this.sortValue(b, key);
      if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1;
      if (typeof x === 'number' && typeof y === 'number') return dir * (x - y);
      return dir * String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  isOptionChecked(key: TaskColKey, value: string): boolean {
    const picked = this.colFilters[key];
    return !picked || picked.includes(value);
  }

  toggleOption(base: Task[], key: TaskColKey, value: string): void {
    const all = this.distinctColValues(base, key);
    const picked = this.colFilters[key] ? [...this.colFilters[key]!] : [...all];
    const next = picked.includes(value) ? picked.filter(v => v !== value) : [...picked, value];
    this.setListFilter(key, next, all);
  }

  onlyOption(key: TaskColKey, value: string): void {
    this.colFilters = { ...this.colFilters, [key]: [value] };
  }

  toggleAllOptions(key: TaskColKey): void {
    const next = { ...this.colFilters };
    if (next[key]) delete next[key]; else next[key] = [];
    this.colFilters = next;
  }

  private setListFilter(key: TaskColKey, picked: string[], all: string[]): void {
    const next = { ...this.colFilters };
    if (all.every(v => picked.includes(v))) delete next[key]; else next[key] = picked;
    this.colFilters = next;
  }

  setDatePreset(preset: 'today' | 'week' | 'month'): void {
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = new Date();
    if (preset === 'today') { this.dateFrom = this.dateTo = ymd(today); return; }
    const from = preset === 'week'
      ? new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)
      : new Date(today.getFullYear(), today.getMonth(), 1);
    this.dateFrom = ymd(from);
    this.dateTo = ymd(today);
  }

  clearColFilter(key: TaskColKey): void {
    if (key === 'title') { this.titleFilter = ''; return; }
    if (key === 'start-date') { this.dateFrom = this.dateTo = ''; return; }
    const next = { ...this.colFilters };
    delete next[key];
    this.colFilters = next;
  }

  clearColFilters(): void {
    this.colFilters = {};
    this.titleFilter = '';
    this.dateFrom = this.dateTo = '';
  }

  clearTableView(): void {
    this.clearColFilters();
    this.sortCol = null;
  }

  // Chips above the table for each active filter
  filterChips(): { key: TaskColKey; text: string }[] {
    const fmt = (d: string) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '…';
    return this.tableCols.filter(c => this.isColFiltered(c.key)).map(c => {
      let text: string;
      if (c.key === 'title') text = `“${this.titleFilter.trim()}”`;
      else if (c.key === 'start-date') text = this.dateFrom && this.dateFrom === this.dateTo ? fmt(this.dateFrom) : `${fmt(this.dateFrom)} – ${fmt(this.dateTo)}`;
      else {
        const picked = this.colFilters[c.key]!;
        text = picked.length === 0 ? 'none' : picked.length <= 2 ? picked.join(', ') : `${picked.length} selected`;
      }
      return { key: c.key, text: `${this.colLabel(c.key)}: ${text}` };
    });
  }

  // The filter box is fixed to the window (the table clips overflow), placed under the funnel — or above it near the bottom
  openColFilter(key: TaskColKey, ev: MouseEvent): void {
    ev.stopPropagation();
    if (this.openFilterCol === key) { this.closeColFilter(); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const width = 312;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const spaceBelow = vh - r.bottom - 14;
    const spaceAbove = r.top - 14;
    const above = spaceBelow < 300 && spaceAbove > spaceBelow;
    this.filterPopPos = {
      left: Math.max(8, Math.min(r.right - width, vw - width - 8)),
      top: above ? r.top - 6 : r.bottom + 6,
      above,
      maxHeight: Math.max(220, Math.min(440, above ? spaceAbove : spaceBelow))
    };
    this.filterOptionSearch = '';
    if (!this.openFilterCol) document.addEventListener('scroll', this.closeFilterOnScroll, true);
    this.openFilterCol = key;
  }

  closeColFilter(): void {
    if (!this.openFilterCol) return;
    this.openFilterCol = null;
    document.removeEventListener('scroll', this.closeFilterOnScroll, true);
  }

  // The page scrolling would leave the box behind its column; scrolling inside the box itself is fine
  private closeFilterOnScroll = (e: Event): void => {
    if (e.target instanceof Element && e.target.closest('.col-filter-pop')) return;
    this.closeColFilter();
  };

  @HostListener('document:keydown.escape')
  onEscapeCloseColFilter(): void {
    this.closeColFilter();
  }

  getCategoryClass(category: string): string {
    switch (category) {
      case 'DEVELOPMENT': return 'development';
      case 'SECURITY': return 'security';
      case 'QUALITY ASSURANCE': return 'qa';
      case 'DESIGN': return 'design';
      case 'DOCUMENTATION': return 'documentation';
      default: return 'default';
    }
  }

  getStatusClass(status: string): string {
    switch (status) {
      case 'NOT STARTED': return 'not-started';
      case 'RUNNING':     return 'in-progress';
      case 'IN PROGRESS': return 'in-progress';
      case 'PAUSED':      return 'pending';
      case 'CLOSED':      return 'on-hold';
      case 'COMPLETED':   return 'completed';
      case 'AUTO CLOSED': return 'auto-closed';
      case 'RE OPEN':     return 're-open';
      default:            return 'default';
    }
  }

  getProgressOffset(percentage: number): number {
    const circumference = 2 * Math.PI * 16; // radius is 16
    return circumference - (percentage / 100) * circumference;
  }
  
  // Get progress offset for top progress circle (radius 54)
  getTopProgressOffset(): number {
    const circumference = 2 * Math.PI * 54; // radius is 54
    return circumference - (this.taskProgress / 100) * circumference;
  }
  
  // Get stroke-dasharray for top progress circle
  getTopProgressDasharray(): number {
    return 2 * Math.PI * 54; // circumference = 2 * π * r
  }

  startTask(taskId: number) {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'Action Blocked',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s).<br>Please close them before starting any task.`,
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'OK'
      });
      return;
    }
    
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Prepare timer action request
    const timerRequest: any = {
      taskId: taskId,
      userId: userId,
      action: 'START'
    };
    
    console.log('Starting task with request:', timerRequest);
    
    // Call API to start timer
    this.api.executeTimer(timerRequest).subscribe({
      next: (response: any) => {
        console.log('Start task API response:', response);
        
        if (response && response.success) {
          console.log('Task started successfully');
          
          // Reset break tracker when starting a task
          this.resetBreakTracker();
          
          // Show success toaster
          this.toasterService.showSuccess('Task Started', 'Task timer has been started successfully!');
          
          // Reload active tasks to get latest updates
          this.loadActiveTasks();
          
          // Recheck AUTO CLOSED count after starting
          this.checkAutoClosedTasksCount();
        } else {
          console.error('Failed to start task:', response?.message);
          this.toasterService.showError('Start Failed', response?.message || 'Failed to start task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error starting task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while starting the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  pauseTask(taskId: number) {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'AUTO CLOSED Tasks Pending',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s) that need to be closed.<br><br>Please close them before pausing any tasks.`,
        confirmButtonText: 'OK',
        confirmButtonColor: '#dc2626'
      });
      return;
    }
    
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Pause the active task timer if this is the active task
    if (this.activeTask && this.activeTask.id === taskId) {
      this.pauseActiveTaskTimer();
    }
    
    // Prepare timer action request
    const timerRequest: any = {
      taskId: taskId,
      userId: userId,
      action: 'PAUSED'
    };
    
    console.log('Pausing task with request:', timerRequest);
    
    // Call API to pause timer
    this.api.executeTimer(timerRequest).subscribe({
      next: (response: any) => {
        console.log('Pause task API response:', response);
        
        if (response && response.success) {
          console.log('Task paused successfully');
          
          // Show success toaster
          this.toasterService.showSuccess('Task Paused', 'Task timer has been paused successfully!');
          
          // Reload active tasks to get latest updates
          this.loadActiveTasks();
          
          // Recheck AUTO CLOSED count after pausing
          this.checkAutoClosedTasksCount();
        } else {
          console.error('Failed to pause task:', response?.message);
          this.toasterService.showError('Pause Failed', response?.message || 'Failed to pause task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error pausing task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while pausing the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  stopTask(taskId: number) {
    // Find the task from the listing
    const taskToStop = [...this.myTasksList, ...this.assignedByMeList].find(t => t.taskId === taskId);
    
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Prepare timer action request
    const timerRequest: any = {
      taskId: taskId,
      userId: userId,
      action: 'STOP'
    };
    
    console.log('Stopping task with request:', timerRequest);
    
    // Call API to stop timer
    this.api.executeTimer(timerRequest).subscribe({
      next: (response: any) => {
        console.log('Stop task API response:', response);
        
        if (response && response.success) {
          console.log('Task stopped successfully');
          
          // Show success toaster
          this.toasterService.showSuccess('Task Stopped', 'Task timer has been stopped successfully!');
          
          // Open the task details modal with status set to CLOSED
          this.openTaskDetailsModalWithClosedStatus(taskToStop || { id: taskId, category: '', title: '' });
          
          // Reload active tasks to get latest updates
          this.loadActiveTasks();
          
          // Recheck AUTO CLOSED count after stopping
          this.checkAutoClosedTasksCount();
        } else {
          console.error('Failed to stop task:', response?.message);
          this.toasterService.showError('Stop Failed', response?.message || 'Failed to stop task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error stopping task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while stopping the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  // Helper method to open task details modal with CLOSED status
  private openTaskDetailsModalWithClosedStatus(task: any) {
    // Create a task object compatible with openTaskDetailsModal
    const taskObj: Task = {
      id: task.id || task.taskId,
      title: task.title || task.taskTitle || '',
      description: task.description || task.taskDescription || '',
      status: 'CLOSED',
      category: task.category || task.taskCategory || '',
      categoryId: task.categoryId,
      loggedHours: task.todayLoggedHours ? this.formatMinutesToTime(task.todayLoggedHours * 60) : '00:00:00',
      totalHours: task.totalTimeHours ? this.formatMinutesToTime(task.totalTimeHours * 60) : '00:00:00',
      startDate: task.startDate || '',
      assignee: task.assignee || '',
      assigneeImage: task.assigneeImage,
      progress: task.progress || 0,
      priority: task.priority as 'HIGH' | 'MEDIUM' | 'LOW'
    };
    
    // Open the modal
    this.selectedTask = taskObj;
    this.selectedTaskStatus = 'closed';
    this.selectedTaskDetailStatus = 'not-closed';
    this.showTaskDetailsModal = true;
    
    // Prevent body scroll
    document.body.style.overflow = 'hidden';
    document.body.style.position = 'relative';
    document.body.style.zIndex = '1';
    
    // Get category ID
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    let categoryId = task.categoryId || this.getCategoryIdFromTask(taskObj);
    
    // Load task details from API
    this.api.getTaskById(taskObj.id, userId, categoryId || 0).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          const taskDetails = response.data;
          
          // Bind all values from API response
          this.selectedTaskId = taskDetails.taskId?.toString() || taskObj.id?.toString() || '';
          this.selectedTaskCategory = taskDetails.categoryName || taskObj.category;
          this.editableTaskTitle = taskDetails.taskTitle || taskObj.title;
          this.editableTaskDescription = taskDetails.taskDescription || taskObj.description || '';
          this.selectedTaskProgress = taskDetails.progressPercentage || taskDetails.progress || 0;
          this.taskProgress = this.selectedTaskProgress;
          
          // Format timers
          this.selectedTaskRunningTimer = this.formatMinutesToTime(taskDetails.todayTotalMinutes || 0);
          this.selectedTaskTotalHours = this.formatMinutesToTime(taskDetails.totalTimeMinutes || 0);
          
          // Set status to CLOSED
          this.selectedTaskDetailStatus = 'not-closed';
          this.dailyRemarks = taskDetails.dailyRemarks || '';
          
          // Bind Project Metadata fields
          this.selectedProjectId = taskDetails.projectId ? taskDetails.projectId.toString() : '';
          this.selectedTaskStartDate = taskDetails.startDate ? this.formatDateForInput(taskDetails.startDate) : '';
          this.selectedTaskEndDate = taskDetails.targetDate ? this.formatDateForInput(taskDetails.targetDate) : '';
          this.selectedTaskEstimatedHours = taskDetails.estimtedHours || taskDetails.estimatedHours || 0;
          
          // Update selected task object
          if (this.selectedTask) {
            this.selectedTask.progress = this.selectedTaskProgress;
            this.selectedTask.status = 'CLOSED';
          }
          
          // Load task files and comments
          this.loadTaskFiles(taskObj.id);
          this.loadComments(taskObj.id);
        }
      },
      error: (error: any) => {
        console.error('Error fetching task details:', error);
        // Set basic values
        this.selectedTaskId = taskObj.id?.toString() || '';
        this.selectedTaskCategory = taskObj.category;
        this.editableTaskTitle = taskObj.title;
        this.editableTaskDescription = taskObj.description || '';
        this.selectedTaskProgress = taskObj.progress || 0;
        this.taskProgress = this.selectedTaskProgress;
        this.selectedTaskRunningTimer = taskObj.loggedHours;
        this.selectedTaskTotalHours = taskObj.totalHours;
        this.selectedTaskDetailStatus = 'not-closed';
      }
    });
  }

  deleteTask(taskId: number) {
    // Show SweetAlert confirmation dialog
    Swal.fire({
      title: 'Are you sure?',
      text: 'Do you want to delete this task? This action cannot be undone.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Yes, delete it!',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#6b7280'
    }).then((result) => {
      if (result.isConfirmed) {
        // Get current user
        const currentUser = this.sessionService.getCurrentUser();
        const userId = currentUser?.empId || currentUser?.employeeId || '';
        
        if (!userId) {
          this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
          return;
        }
        
        // Prepare delete request
        const deleteRequest: any = {
          taskId: taskId,
          userId: userId
        };
        
        console.log('Deleting task with request:', deleteRequest);
        
        // Call API to delete task
        this.api.deleteTask(deleteRequest).subscribe({
          next: (response: any) => {
            console.log('Delete task API response:', response);
            
            if (response && response.success) {
              console.log('Task deleted successfully');
              
              // Show success toaster
              this.toasterService.showSuccess('Task Deleted', 'Task has been deleted successfully!');
              
              // Reload active tasks to refresh the list
              this.loadActiveTasks();
            } else {
              console.error('Failed to delete task:', response?.message);
              this.toasterService.showError('Delete Failed', response?.message || 'Failed to delete task. Please try again.');
            }
          },
          error: (error: any) => {
            console.error('Error deleting task:', error);
            const errorMessage = error?.error?.message || error?.message || 'An error occurred while deleting the task.';
            this.toasterService.showError('Error', errorMessage);
          }
        });
      }
    });
  }

  editTask(taskId: number) {
    // Find the task by ID
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) {
      this.toasterService.showError('Error', 'Task not found');
      return;
    }
    
    // Set selected task and open task details modal in edit mode
    this.selectedTask = task;
    this.openTaskDetailsModal(task);
  }

  updateTaskCounts() {
    // Update the task counts based on current tasks
    // For now, we'll assume all tasks in the list are "MY TASKS"
    // In a real application, you might have a property to distinguish between "MY TASKS" and "ASSIGNED TO OTHERS"
    this.myTasksCount = this.tasks.length;
    // assignedToOthersCount would be calculated based on different criteria
  }

  // Modal methods
  openCreateTaskModal() {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'Action Blocked',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s).<br>Please close them before creating a new task.`,
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'OK'
      });
      return;
    }
    
    this.showSelectTaskModal = true;
    document.body.style.overflow = 'hidden';
    
    // Load task categories when modal opens
    this.loadTaskCategories();
    
    // Clear search term
    this.selectTaskSearchTerm = '';
  }

  closeCreateTaskModal() {
    this.showCreateTaskModal = false;
    document.body.style.overflow = 'auto';
    this.resetForm();
  }

  // Break management methods
  toggleBreak() {
    this.isOnBreak = !this.isOnBreak;
    this.breakStatus = this.isOnBreak ? 'On Break' : 'Working';

    if (this.isOnBreak) {
      // Start break timer
      this.startBreakTimer();
      console.log('Break started');
    } else {
      // End break and resume work
      this.endBreakTimer();
      console.log('Break ended, resuming work');
    }
  }

  // Start the live timer for active task
  private startActiveTaskTimer() {
    // Safety check: Stop break timer if it's running
    if (this.breakTimerInterval) {
      clearInterval(this.breakTimerInterval);
      this.breakTimerInterval = null;
      console.log('Break timer stopped because task timer is starting');
    }
    
    // Clear any existing task timer
    if (this.activeTaskTimerInterval) {
      clearInterval(this.activeTaskTimerInterval);
      this.activeTaskTimerInterval = null;
    }

    // Get the current logged time from the active task
    if (this.activeTask) {
      const taskData = [...this.myTasksList, ...this.assignedByMeList].find(t => t.taskId === this.activeTask?.id);
      if (taskData && taskData.todayLoggedHours) {
        // Convert minutes to seconds
        this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
      } else {
        this.activeTaskElapsedSeconds = 0;
      }
    }

    // Set start time
    this.activeTaskStartTime = new Date();

    // Start the interval timer
    this.activeTaskTimerInterval = setInterval(() => {
      this.activeTaskElapsedSeconds++;
      this.updateActiveTaskTimerDisplay();
    }, 1000);

    console.log('Active task timer started');
  }

  // Pause the live timer for active task
  private pauseActiveTaskTimer() {
    if (this.activeTaskTimerInterval) {
      clearInterval(this.activeTaskTimerInterval);
      this.activeTaskTimerInterval = null;
    }
    
    // When pausing, update the display with current elapsed time from task data
    if (this.activeTask) {
      const taskData = [...this.myTasksList, ...this.assignedByMeList].find(t => t.taskId === this.activeTask?.id);
      if (taskData && taskData.todayLoggedHours) {
        // Convert minutes to seconds
        this.activeTaskElapsedSeconds = Math.floor(taskData.todayLoggedHours * 60);
        // Update the display to show the paused time
        this.updateActiveTaskTimerDisplay();
      }
    }
    
    console.log('Active task timer paused, showing elapsed time:', this.activeTaskTimer);
  }

  // Stop and reset the live timer for active task
  private stopActiveTaskTimer() {
    if (this.activeTaskTimerInterval) {
      clearInterval(this.activeTaskTimerInterval);
      this.activeTaskTimerInterval = null;
    }
    this.activeTaskElapsedSeconds = 0;
    this.activeTaskStartTime = null;
    this.updateActiveTaskTimerDisplay();
    console.log('Active task timer stopped');
  }

  // Update the timer display
  private updateActiveTaskTimerDisplay() {
    const hours = Math.floor(this.activeTaskElapsedSeconds / 3600);
    const minutes = Math.floor((this.activeTaskElapsedSeconds % 3600) / 60);
    const seconds = this.activeTaskElapsedSeconds % 60;

    this.activeTaskTimer =
      `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    
    // Trigger change detection to update the view
    this.cdr.detectChanges();
  }

  private startBreakTimer() {
    // In a real application, you would start a break timer here
    // For now, we'll just update the status
    this.breakTimerDisplay = '00:00:00';
    this.breakTimerCaption = 'Break started';
  }

  private endBreakTimer() {
    // Reset break countdown
    this.breakTimerDisplay = '00:00:00';
    this.breakTimerCaption = 'Break ended';
  }

  // Break Tracker Methods
  selectBreakType(type: 'lunch' | 'travel' | 'quick') {
    this.selectedBreakType = type;
    if (!this.isBreakRunning) {
      this.updateBreakCaption();
    }
  }

  // Helper method to get break reason from selected break type
  private getBreakReasonFromType(): string {
    if (!this.selectedBreakType) {
      return '';
    }
    return this.selectedBreakType.toUpperCase();
  }

  startBreak() {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'Action Blocked',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s).<br>Please close them before starting a break.`,
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'OK'
      });
      return;
    }
    
    if (!this.selectedBreakType) return;

    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Pause the active task timer when break starts
    if (this.activeTask && this.activeTask.status === 'RUNNING') {
      this.pauseActiveTaskTimer();
    }

    // Prepare break request with uppercase break type
    const breakRequest: any = {
      userId: userId,
      action: 'START',
      reason: this.selectedBreakType.toUpperCase(),
      remarks: this.breakRemarks || ''
    };

    console.log('Starting break with request:', breakRequest);

    // Call API to start break
    this.api.userBreak(breakRequest).subscribe({
      next: (response: any) => {
        console.log('Start break API response:', response);
        
        if (response && response.success) {
          console.log('Break started successfully');
          
          // Update local state
          this.isBreakRunning = true;
          this.isBreakPaused = false;
          this.breakStartTime = new Date();
          this.breakElapsedSeconds = 0;
          this.breakId = response.data?.breakId || null;
          this.breakReason = this.selectedBreakType?.toUpperCase() || '';
          this.updateBreakCaption();

          // Start local timer for display
          this.breakTimerInterval = setInterval(() => {
            if (!this.isBreakPaused) {
              this.breakElapsedSeconds++;
              this.updateBreakTimerDisplay();
            }
          }, 1000);
          
          // Show success toaster
          this.toasterService.showSuccess('Break Started', `${this.selectedBreakType?.toUpperCase()} has been started successfully!`);
          
          // Reload active tasks to update status
          this.loadActiveTasks();
        } else {
          console.error('Failed to start break:', response?.message);
          this.toasterService.showError('Start Failed', response?.message || 'Failed to start break. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error starting break:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while starting the break.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  pauseBreak() {
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Prepare break request with remarks and reason
    const breakRequest: any = {
      userId: userId,
      action: 'PAUSED',
      remarks: this.breakRemarks || '',
      reason: this.getBreakReasonFromType()
    };

    console.log('Pausing break with request:', breakRequest);

    // Call API to pause break
    this.api.userBreak(breakRequest).subscribe({
      next: (response: any) => {
        console.log('Pause break API response:', response);
        
        if (response && response.success) {
          console.log('Break paused successfully');
          
          // Update local state
          this.isBreakPaused = true;
          this.updateBreakCaption();
          
          // Show success toaster
          this.toasterService.showSuccess('Break Paused', 'Break has been paused successfully!');
          
          // Reload active tasks
          this.loadActiveTasks();
        } else {
          console.error('Failed to pause break:', response?.message);
          this.toasterService.showError('Pause Failed', response?.message || 'Failed to pause break. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error pausing break:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while pausing the break.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  resumeBreak() {
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Prepare break request with remarks and reason
    const breakRequest: any = {
      userId: userId,
      action: 'RESUME',
      remarks: this.breakRemarks || '',
      reason: this.getBreakReasonFromType()
    };

    console.log('Resuming break with request:', breakRequest);

    // Call API to resume break
    this.api.userBreak(breakRequest).subscribe({
      next: (response: any) => {
        console.log('Resume break API response:', response);
        
        if (response && response.success) {
          console.log('Break resumed successfully');
          
          // Update local state
          this.isBreakPaused = false;
          this.updateBreakCaption();
          
          // Show success toaster
          this.toasterService.showSuccess('Break Resumed', 'Break has been resumed successfully!');
          
          // Reload active tasks
          this.loadActiveTasks();
        } else {
          console.error('Failed to resume break:', response?.message);
          this.toasterService.showError('Resume Failed', response?.message || 'Failed to resume break. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error resuming break:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while resuming the break.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  stopBreak() {
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Prepare break request with remarks and reason
    const breakRequest: any = {
      userId: userId,
      action: 'STOP',
      remarks: this.breakRemarks || '',
      reason: this.getBreakReasonFromType()
    };

    console.log('Stopping break with request:', breakRequest);

    // Call API to stop break
    this.api.userBreak(breakRequest).subscribe({
      next: (response: any) => {
        console.log('Stop break API response:', response);
        
        if (response && response.success) {
          console.log('Break stopped successfully');
          
          // Clear timer
          if (this.breakTimerInterval) {
            clearInterval(this.breakTimerInterval);
            this.breakTimerInterval = null;
          }

          // Reset all break state
          this.isBreakRunning = false;
          this.isBreakPaused = false;
          this.breakElapsedSeconds = 0;
          this.breakTimerDisplay = '00:00:00';
          this.breakRemarks = '';
          this.selectedBreakType = null;
          this.breakId = null;
          this.breakReason = null;
          this.updateBreakCaption();
          
          // Show success toaster
          this.toasterService.showSuccess('Break Ended', 'Break has been ended successfully!');
          
          // Reload active tasks
          this.loadActiveTasks();
        } else {
          console.error('Failed to stop break:', response?.message);
          this.toasterService.showError('Stop Failed', response?.message || 'Failed to stop break. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error stopping break:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while stopping the break.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  // Helper method to reset break tracker state
  private resetBreakTracker() {
    console.log('Resetting break tracker');
    
    // Clear timer interval if running
    if (this.breakTimerInterval) {
      clearInterval(this.breakTimerInterval);
      this.breakTimerInterval = null;
    }

    // Reset all break state variables
    this.isBreakRunning = false;
    this.isBreakPaused = false;
    this.breakElapsedSeconds = 0;
    this.breakTimerDisplay = '00:00:00';
    this.breakRemarks = '';
    this.selectedBreakType = null;
    this.breakId = null;
    this.breakReason = null;
    this.breakStartTime = null;
    this.isOnBreak = false;
    this.breakStatus = 'NONE';
    
    // Update caption to default
    this.updateBreakCaption();
  }

  // Helper method to initialize break timer from API data
  private initializeBreakTimerFromAPI(breakStart: string | Date) {
    console.log('=== Initializing break timer from API ===');
    console.log('Break status:', this.breakStatus);
    console.log('Break start:', breakStart);
    
    // Check for both 'RUNNING' and 'OPEN' status
    if ((this.breakStatus === 'RUNNING' || this.breakStatus === 'OPEN') && breakStart) {
      console.log('>>> Starting RUNNING/OPEN break timer');
      // Calculate elapsed time from breakStart
      const breakStartTime = new Date(breakStart);
      const now = new Date();
      const elapsedMilliseconds = now.getTime() - breakStartTime.getTime();
      const elapsedSeconds = Math.max(0, Math.floor(elapsedMilliseconds / 1000)); // Ensure never negative
      
      console.log('Calculated elapsed seconds:', elapsedSeconds, 'from', breakStartTime, 'to', now);
      
      // Set break state
      this.isBreakRunning = true;
      this.isBreakPaused = false;
      this.breakStartTime = breakStartTime;
      this.breakElapsedSeconds = elapsedSeconds;
      
      // Update display
      this.updateBreakTimerDisplay();
      this.updateBreakCaption();
      
      console.log('Break state set:', {
        isBreakRunning: this.isBreakRunning,
        breakTimerDisplay: this.breakTimerDisplay
      });
      
      // Start the timer interval if not already running
      if (!this.breakTimerInterval) {
        this.breakTimerInterval = setInterval(() => {
          if (!this.isBreakPaused) {
            this.breakElapsedSeconds++;
            this.updateBreakTimerDisplay();
          }
        }, 1000);
        console.log('Break timer interval started');
      }
    } else if (this.breakStatus === 'PAUSED' && breakStart) {
      console.log('>>> Starting PAUSED break timer');
      // Break is paused
      const breakStartTime = new Date(breakStart);
      const now = new Date();
      const elapsedMilliseconds = now.getTime() - breakStartTime.getTime();
      const elapsedSeconds = Math.max(0, Math.floor(elapsedMilliseconds / 1000)); // Ensure never negative
      
      this.isBreakRunning = true;
      this.isBreakPaused = true;
      this.breakStartTime = breakStartTime;
      this.breakElapsedSeconds = elapsedSeconds;
      
      // Update display
      this.updateBreakTimerDisplay();
      this.updateBreakCaption();
      
      // Stop the timer interval
      if (this.breakTimerInterval) {
        clearInterval(this.breakTimerInterval);
        this.breakTimerInterval = null;
      }
    } else {
      console.log('>>> No active break, resetting');
      // No active break - reset break tracker
      if (this.breakStatus === 'NONE') {
        this.isBreakRunning = false;
        this.isBreakPaused = false;
        this.breakElapsedSeconds = 0;
        this.breakTimerDisplay = '00:00:00';
        this.selectedBreakType = null;
        
        // Stop timer if running
        if (this.breakTimerInterval) {
          clearInterval(this.breakTimerInterval);
          this.breakTimerInterval = null;
        }
        
        this.updateBreakCaption();
      }
    }
  }

  private updateBreakTimerDisplay() {
    const hours = Math.floor(this.breakElapsedSeconds / 3600);
    const minutes = Math.floor((this.breakElapsedSeconds % 3600) / 60);
    const seconds = this.breakElapsedSeconds % 60;

    this.breakTimerDisplay =
      `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  private updateBreakCaption() {
    if (!this.selectedBreakType && !this.isBreakRunning) {
      this.breakTimerCaption = 'Select break type to start';
    } else if (this.selectedBreakType && !this.isBreakRunning) {
      const typeNames = {
        lunch: 'Lunch Break',
        travel: 'Travel Break',
        quick: 'Quick Break'
      };
      this.breakTimerCaption = `Ready to start ${typeNames[this.selectedBreakType]}`;
    } else if (this.isBreakRunning && this.isBreakPaused) {
      this.breakTimerCaption = 'Break paused';
    } else if (this.isBreakRunning) {
      const typeNames = {
        lunch: 'Lunch',
        travel: 'Travel',
        quick: 'Quick'
      };
      this.breakTimerCaption = `${typeNames[this.selectedBreakType!]} break in progress`;
    }
  }

  getBreakStatusCaption(): string {
    if (!this.selectedBreakType && !this.isBreakRunning) {
      return 'Choose your break type above';
    } else if (this.selectedBreakType && !this.isBreakRunning) {
      // Show meaningful message based on break type
      const messages: { [key: string]: string } = {
        quick: '⚡ Quick break - Recharge yourself!',
        lunch: '🍽️ Enjoy your lunch break!',
        travel: '🚗 Enjoy your travel time!'
      };
      return messages[this.selectedBreakType!] || 'Click Start when ready';
    } else if (this.isBreakRunning && this.isBreakPaused) {
      return 'Break timer paused';
    } else if (this.isBreakRunning) {
      // Show meaningful message based on break type while running
      const runningMessages: { [key: string]: string } = {
        quick: '⚡ Quick break in progress - Enjoy!',
        lunch: '🍽️ Enjoy your lunch break!',
        travel: '🚗 Safe travels!'
      };
      return runningMessages[this.selectedBreakType!] || 'Enjoy your break! 😊';
    }
    return '';
  }

  closeSelectTaskModal() {
    this.showSelectTaskModal = false;
    document.body.style.overflow = 'auto';
  }

  // Manage Tasks Modal Methods
  openManageTasksModal() {
    this.showManageTasksModal = true;
    this.isAddingNewCategory = false;
    this.manageDepartmentList = []; // Reset before loading
    
    const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
    const userDeptId = currentUser.departmentID || currentUser.deptId || currentUser.departmentId;
    
    this.selectedManageDeptId = userDeptId || 0;
    
    // Set display filter name for legacy usage
    if (userDeptId && this.departmentMasterList.length > 0) {
      const userDept = this.departmentMasterList.find(dept => dept.departmentId === userDeptId);
      this.selectedDepartmentFilter = userDept ? userDept.deptName : 'ALL';
    } else {
      this.selectedDepartmentFilter = 'ALL';
    }

    // Call getDepartmentTaskCategories API
    if (userDeptId) {
      this.loadManageDeptCategories(userDeptId);
    }
    
    document.body.style.overflow = 'hidden';
  }

  loadManageDeptCategories(deptId: number) {
    this.api.getDepartmentTaskCategories(deptId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.manageDepartmentList = (response.data.allDepartmentList || []).map((cat: any) => {
            const estimatedMinutes = cat.estimatedHours || cat.eSTIMATEDHOURS || 0;
            return {
              categoryId: cat.categoryId,
              categoryName: cat.categoryName,
              departmentId: cat.departmentId,
              departmentName: cat.departmentName,
              sequenceNumber: estimatedMinutes,
              timeDisplay: this.minutesToTimeFormat(estimatedMinutes),
              isFavourite: cat.isFav || 'N',
              isEditing: false,
              selectedFields: ((cat.fields || cat.fieldList || cat.Fields || cat.FieldList || []) as any[])
                .filter((f: any) => f && (f.fieldId || f.FieldId) && (f.fieldName || f.FieldName))
                .map((f: any) => ({ fieldId: f.fieldId || f.FieldId, fieldName: f.fieldName || f.FieldName }))
            };
          });
          console.log('Manage Task Categories loaded for dept', deptId, ':', this.manageDepartmentList.length);
        }
      },
      error: (err: any) => {
        console.error('Error loading department task categories:', err);
      }
    });
  }

  onManageDeptFilterChange() {
    this.manageDepartmentList = []; // Clear first
    if (this.selectedManageDeptId && this.selectedManageDeptId !== 0) {
      this.loadManageDeptCategories(this.selectedManageDeptId);
    }
  }

  loadAvailableFields(deptId: number) {
    this.api.getAllFieldsAsync(deptId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.availableFields = response.data;
        } else {
          this.availableFields = [];
        }
      },
      error: () => { this.availableFields = []; }
    });
  }

  getFilteredAvailableFields(): any[] {
    if (!this.fieldSearchTerm.trim()) return this.availableFields;
    const s = this.fieldSearchTerm.toLowerCase();
    return this.availableFields.filter(f => f.fieldName.toLowerCase().includes(s));
  }

  isCategoryFieldSelected(fieldId: number, selectedFields: { fieldId: number; fieldName: string }[]): boolean {
    return selectedFields.some(f => f.fieldId === fieldId);
  }

  toggleCategoryField(field: any, selectedFields: { fieldId: number; fieldName: string }[]) {
    const idx = selectedFields.findIndex(f => f.fieldId === field.fieldId);
    if (idx >= 0) {
      selectedFields.splice(idx, 1);
    } else {
      selectedFields.push({ fieldId: field.fieldId, fieldName: field.fieldName });
    }
  }

  removeCategoryField(fieldId: number, selectedFields: { fieldId: number; fieldName: string }[]) {
    const idx = selectedFields.findIndex(f => f.fieldId === fieldId);
    if (idx >= 0) selectedFields.splice(idx, 1);
  }

  closeManageTasksModal() {
    this.showManageTasksModal = false;
    this.isAddingNewCategory = false;
    this.manageDepartmentList = []; // Clear manage list on close
    this.cancelAllEdits();
    document.body.style.overflow = 'auto';
  }

  // Start editing a task category
  startEditCategory(category: TaskCategory) {
    // Cancel other edits first
    this.taskCategories.forEach(cat => cat.isEditing = false);
    this.favouriteList.forEach(cat => cat.isEditing = false);
    this.departmentList.forEach(cat => cat.isEditing = false);
    this.allDepartmentList.forEach(cat => cat.isEditing = false);
    this.manageDepartmentList.forEach(cat => cat.isEditing = false);
    
    // Close add form if open
    this.isAddingNewCategory = false;
    this.fieldSearchTerm = '';
    this.showFieldsDropdown = false;
    
    // Initialize timeDisplay from sequenceNumber if not already set
    if (!category.timeDisplay && category.sequenceNumber) {
      category.timeDisplay = this.minutesToTimeFormat(category.sequenceNumber);
    }

    // Initialize selectedFields from category's existing fields
    if (!category.selectedFields) {
      category.selectedFields = [];
    }
    
    // Enable editing for this category
    category.isEditing = true;

    // Load available fields using current dept filter
    const deptId = this.selectedManageDeptId || category.departmentId;
    if (deptId) this.loadAvailableFields(deptId);
    
    console.log('Editing category:', category.categoryName);
  }

  // Save edited category
  saveCategory(category: TaskCategory) {
    if (category.categoryName.trim() && category.departmentId) {
      // Get current user
      const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
      const userId = currentUser.empId || currentUser.employeeId || '1';

      // Prepare API request
      const request: any = {
        categoryId: category.categoryId,
        categoryName: category.categoryName.trim(),
        departmentId: category.departmentId,
        createdBy: userId,
        estimatedHours: category.sequenceNumber || 0,
        fieldMappingList: (category.selectedFields || []).map(f => f.fieldId)
      };

      // Call API to update category
      this.api.saveTaskCategory(request).subscribe({
        next: (response: any) => {
          if (response && response.success) {
            category.isEditing = false;
            console.log('Category updated successfully:', response);
            
            // Show success toaster
            this.toasterService.showSuccess('Success', 'Task category updated successfully');
            
            // Reload task categories to get fresh data
            this.loadTaskCategories();
          } else {
            console.error('Failed to update category:', response?.message);
            this.toasterService.showError('Error', 'Failed to update category: ' + (response?.message || 'Unknown error'));
          }
        },
        error: (error: any) => {
          console.error('Error updating category:', error);
          this.toasterService.showError('Error', 'Error updating category. Please try again.');
        }
      });
    }
  }

  // Cancel editing
  cancelEdit(category: TaskCategory) {
    category.isEditing = false;
    // Reload original data from API to discard changes
    this.loadTaskCategories();
  }

  // Cancel all edits
  cancelAllEdits() {
    this.taskCategories.forEach(cat => cat.isEditing = false);
  }

  // Delete category
  deleteCategory(categoryId: number) {
    if (confirm('Are you sure you want to delete this task category?')) {
      this.allDepartmentList = this.allDepartmentList.filter(cat => cat.categoryId !== categoryId);
      this.taskCategories = [...this.allDepartmentList];
      console.log('Category deleted:', categoryId);
      // In real app, make API call to delete
    }
  }

  // Show add new category form
  showAddCategoryForm() {
    this.isAddingNewCategory = true;
    this.newCategorySelectedFields = [];
    this.fieldSearchTerm = '';
    this.showFieldsDropdown = false;
    
    // Set default department to logged-in user's department
    const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
    const userDeptId = currentUser.departmentID || currentUser.deptId || currentUser.departmentId;
    
    if (userDeptId && this.departmentMasterList.length > 0) {
      const userDept = this.departmentMasterList.find(dept => dept.departmentId === userDeptId);
      if (userDept) {
        this.newTaskCategory = { 
          categoryId: 0, 
          categoryName: '', 
          departmentId: userDept.departmentId, 
          departmentName: userDept.deptName,
          sequenceNumber: 0,
          timeDisplay: ''
        };
        console.log('Default department set for new category:', userDept.deptName);
      } else {
        this.newTaskCategory = { categoryId: 0, categoryName: '', departmentId: 0, departmentName: '', sequenceNumber: 0, timeDisplay: '' };
      }
    } else {
      this.newTaskCategory = { categoryId: 0, categoryName: '', departmentId: 0, departmentName: '', sequenceNumber: 0, timeDisplay: '' };
    }

    // Load fields using the current manage dept filter
    const deptId = this.selectedManageDeptId || userDeptId;
    if (deptId) this.loadAvailableFields(deptId);
    
    this.cancelAllEdits();
  }

  // Cancel adding new category
  cancelAddCategory() {
    this.isAddingNewCategory = false;
    this.newTaskCategory = { categoryId: 0, categoryName: '', departmentId: 0, departmentName: '', sequenceNumber: 0, timeDisplay: '' };
  }

  // Handle department dropdown change
  onDepartmentChange(departmentId: number, category: TaskCategory): void {
    const selectedDept = this.departmentMasterList.find(dept => dept.departmentId === departmentId);
    if (selectedDept) {
      category.departmentId = departmentId;
      category.departmentName = selectedDept.deptName;
      console.log('Department changed:', selectedDept.deptName);
    }
  }

  // Save new category
  saveNewCategory() {
    if (this.newTaskCategory.categoryName.trim() && this.newTaskCategory.departmentId) {
      // Get current user
      const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
      const userId = currentUser.empId || currentUser.employeeId || '1';

      // Convert HH:MM to total minutes
      const totalMinutes = this.parseTimeToMinutes(this.newTaskCategory.timeDisplay || '00:00');

      // Prepare API request
      const request: any = {
        categoryName: this.newTaskCategory.categoryName.trim(),
        departmentId: this.newTaskCategory.departmentId,
        createdBy: userId,
        estimatedHours: totalMinutes,
        fieldMappingList: this.newCategorySelectedFields.map(f => f.fieldId)
      };

      // Call API to create category
      this.api.saveTaskCategory(request).subscribe({
        next: (response: any) => {
          if (response && response.success) {
            console.log('Category created successfully:', response);
            
            // Show success toaster
            this.toasterService.showSuccess('Success', 'Task category created successfully');
            
            // Reset form
            this.isAddingNewCategory = false;
            this.newTaskCategory = { categoryId: 0, categoryName: '', departmentId: 0, departmentName: '', sequenceNumber: 0, timeDisplay: '' };
            
            // Reload task categories to get fresh data
            this.loadTaskCategories();
          } else {
            console.error('Failed to create category:', response?.message);
            this.toasterService.showError('Error', 'Failed to create category: ' + (response?.message || 'Unknown error'));
          }
        },
        error: (error: any) => {
          console.error('Error creating category:', error);
          this.toasterService.showError('Error', 'Error creating category. Please try again.');
        }
      });
    }
  }

  // Parse HH:MM format to total minutes
  private parseTimeToMinutes(timeStr: string): number {
    if (!timeStr || timeStr.trim() === '') return 0;
    const parts = timeStr.split(':');
    if (parts.length !== 2) return 0;
    
    const hours = parseInt(parts[0], 10) || 0;
    const minutes = parseInt(parts[1], 10) || 0;
    
    // Validate ranges (hours can exceed 23 for estimated task duration)
    const validHours = Math.max(hours, 0);
    const validMinutes = Math.min(Math.max(minutes, 0), 59);
    
    return validHours * 60 + validMinutes;
  }

  // Handle time input - format as HH:MM
  onTimeInput(category: TaskCategory): void {
    if (!category.timeDisplay) return;
    
    let input = category.timeDisplay.replace(/[^0-9:]/g, '');
    
    // Auto-format as user types: insert colon after 2 digits if no colon yet
    if (!input.includes(':') && input.length >= 2) {
      input = input.substring(0, 2) + ':' + input.substring(2);
    }
    
    // Limit to HHH:MM format (max 6 chars to support hours > 23)
    if (input.length > 6) {
      input = input.substring(0, 6);
    }
    
    category.timeDisplay = input;
    
    // Update sequenceNumber for backend whenever a valid partial or full time is entered
    if (input.includes(':') && input.split(':')[1].length > 0) {
      category.sequenceNumber = this.parseTimeToMinutes(input);
    }
  }

  setSelectTaskTab(tab: 'favorites' | 'myDepartment' | 'all') {
    this.selectTaskActiveTab = tab;
  }

  // Get count of favorite/pinned tasks
  getFavoritesCount(): number {
    return this.favouriteList.length;
  }

  // Get count of tasks in user's department
  getMyDepartmentTasksCount(): number {
    return this.departmentList.length;
  }

  // Get count of all department tasks
  getAllDepartmentTasksCount(): number {
    return this.allDepartmentList.length;
  }

  // Get favorite task categories
  getFavouriteTaskList(): TaskCategory[] {
    return this.favouriteList;
  }

  // Get filtered favorite task categories based on search
  getFilteredFavouriteTaskList(): TaskCategory[] {
    if (!this.selectTaskSearchTerm || this.selectTaskSearchTerm.trim() === '') {
      return this.favouriteList;
    }
    
    const searchLower = this.selectTaskSearchTerm.toLowerCase().trim();
    return this.favouriteList.filter(task => 
      task.categoryName.toLowerCase().includes(searchLower) ||
      task.departmentName?.toLowerCase().includes(searchLower)
    );
  }

  // Get department task categories
  getDepartmentTaskList(): TaskCategory[] {
    return this.departmentList;
  }

  // Get filtered department task categories based on search
  getFilteredDepartmentTaskList(): TaskCategory[] {
    if (!this.selectTaskSearchTerm || this.selectTaskSearchTerm.trim() === '') {
      return this.departmentList;
    }
    
    const searchLower = this.selectTaskSearchTerm.toLowerCase().trim();
    return this.departmentList.filter(task => 
      task.categoryName.toLowerCase().includes(searchLower) ||
      task.departmentName?.toLowerCase().includes(searchLower)
    );
  }

  // Get all department task categories
  getAllDepartmentTaskList(): TaskCategory[] {
    return this.allDepartmentList;
  }

  // Get filtered all department task categories based on search
  getFilteredAllDepartmentTaskList(): TaskCategory[] {
    if (!this.selectTaskSearchTerm || this.selectTaskSearchTerm.trim() === '') {
      return this.allDepartmentList;
    }
    
    const searchLower = this.selectTaskSearchTerm.toLowerCase().trim();
    return this.allDepartmentList.filter(task => 
      task.categoryName.toLowerCase().includes(searchLower) ||
      task.departmentName?.toLowerCase().includes(searchLower)
    );
  }

  // Toggle favourite status of a task category
  toggleFavourite(category: TaskCategory, event: Event): void {
    event.stopPropagation(); // Prevent task selection when clicking star
    
    // Get current user
    const currentUser = JSON.parse(localStorage.getItem('current_user') || '{}');
    const userId = currentUser.empId || currentUser.employeeId || '1';
    
    // Determine new favourite status (toggle)
    const newFavouriteStatus: 'Y' | 'N' = category.isFavourite === 'Y' ? 'N' : 'Y';
    
    // Prepare API request
    const request: any = {
      userId: userId,
      categoryId: category.categoryId,
      isFavourite: newFavouriteStatus
    };
    
    console.log('Toggling favourite:', {
      categoryName: category.categoryName,
      currentStatus: category.isFavourite,
      newStatus: newFavouriteStatus
    });
    
    // Call API to toggle favourite
    this.api.toggleFavouriteCategory(request).subscribe({
      next: (response: any) => {
        if (response && response.success) {
          console.log('Favourite toggled successfully:', response);
          
          // Check if the message indicates it's already in favourites (even with success: true)
          const message = response?.message || '';
          if (message.toLowerCase().includes('already') && message.toLowerCase().includes('favourite')) {
            this.toasterService.showWarning('Already Added', `${category.categoryName} is already in your favourites!`);
          } else {
            // Show success toaster based on action
            if (newFavouriteStatus === 'Y') {
              this.toasterService.showSuccess('Success', `${category.categoryName} added to favourites!`);
            } else {
              this.toasterService.showSuccess('Success', `${category.categoryName} removed from favourites!`);
            }
          }
          
          // Reload task categories to update all lists
          this.loadTaskCategories();
        } else {
          console.error('Failed to toggle favourite:', response?.message);
          
          // Check if the message indicates it's already in favourites
          const message = response?.message || '';
          if (message.toLowerCase().includes('already') && message.toLowerCase().includes('favourite')) {
            this.toasterService.showWarning('Already Added', `${category.categoryName} is already in your favourites!`);
          } else {
            this.toasterService.showError('Error', 'Failed to update favourite status: ' + (message || 'Unknown error'));
          }
        }
      },
      error: (error: any) => {
        console.error('Error toggling favourite:', error);
        
        // Check if error response contains "already in favourites" message
        const errorMessage = error?.error?.message || error?.message || '';
        if (errorMessage.toLowerCase().includes('already') && errorMessage.toLowerCase().includes('favourite')) {
          this.toasterService.showWarning('Already Added', `${category.categoryName} is already in your favourites!`);
        } else {
          this.toasterService.showError('Error', 'Error updating favourite status. Please try again.');
        }
      }
    });
  }

  // Check if a category is favourited
  isFavourited(category: TaskCategory): boolean {
    return category.isFavourite === 'Y';
  }

  // Check if a category already has tasks in My Tasks list
  hasExistingTaskInMyList(category: TaskCategory): boolean {
    // Check if any task in myTasksList has the same category name
    return this.myTasksList.some(task => 
      task.taskCategory?.toLowerCase() === category.categoryName?.toLowerCase()
    );
  }

  // Select a task category - opens task details modal
  selectTask(category: TaskCategory): void {
    this.newTaskCategory = category;
    this.selectedCategoryId = category.categoryId;
    console.log('Selected task category:', category);
    
    // Get current user from session
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Always treat as NEW task assignment from Select Task modal
    // Task details will be loaded after saving
    console.log('Opening modal for new task assignment with categoryId:', category.categoryId, 'estimatedHours:', category.sequenceNumber);
    
    // Set properties for standalone modal component
    this.selectedTaskIdForModal = 0; // 0 indicates new task
    this.selectedUserIdForModal = userId;
    this.selectedCategoryIdForModal = category.categoryId;
    this.selectedCategoryNameForModal = category.categoryName; // Pass category name for new tasks
    this.selectedTaskEstimatedHours = category.sequenceNumber || 0; // Pass estimated hours from category
    
    // Hide the Select Task modal
    this.showSelectTaskModal = false;
    
    // Show the task details modal
    this.showTaskDetailsModal = true;
    
    // Prevent body scroll
    document.body.style.overflow = 'hidden';
  }

  // Add task to My Tasks list — directly saves without modal
  addTaskToMyList(category: TaskCategory): void {
    const currentUser = this.sessionService.getCurrentUser();
    const createdBy = currentUser?.empId || currentUser?.employeeId || '';

    if (!createdBy) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    const taskSaveRequest: TaskSaveDto = {
      taskId: 0,
      categoryId: category.categoryId,
      taskTitle: '',
      description: '',
      projectId: 0,
      departmentId: category.departmentId || 0,
      count: 0,
      dailyCount: 0,
      targetDate: undefined,
      startDate: undefined,
      progress: 0,
      status: 'NOT STARTED',
      createdBy: createdBy,
      assignees: [createdBy],
      customFields: [],
      estimatedHours: category.sequenceNumber || 0,
      userID: createdBy
    };

    this.api.saveTaskBulk(taskSaveRequest).subscribe({
      next: (_response: any) => {
        this.toasterService.showSuccess('Task Added', 'Task has been added to your list!');
        this.loadActiveTasks();
      },
      error: (error: any) => {
        const msg = error?.error?.message || error?.error?.title || error?.message || 'Failed to add task. Please try again.';
        const alreadyExists = msg.toLowerCase().includes('already') || msg.toLowerCase().includes('exist');
        if (alreadyExists) {
          this.toasterService.showWarning('Already Added', 'This task is already in your list.');
        } else {
          this.toasterService.showError('Error', msg);
        }
      }
    });
  }

  openTaskDetailsModal(task: Task) {
    // Always use the logged-in user's session ID as userId.
    // GetTaskById uses P_USER_ID to load the viewer's time logs and department —
    // it should always be the person currently viewing, not a third-party assignee.
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    console.log('Opening task details modal - userId:', userId, 'tab:', this.activeTab);
    
    // Get category ID from the task directly or from lookup
    let categoryId = task.categoryId || this.getCategoryIdFromTask(task);
    
    console.log('Opening task details modal:', {
      taskId: task.id,
      userId: userId,
      categoryId: categoryId,
      activeTab: this.activeTab,
      assigneeId: task.assigneeId
    });
    
    // Set properties for standalone modal component
    this.selectedTaskIdForModal = task.id;
    this.selectedUserIdForModal = userId;
    this.selectedCategoryIdForModal = categoryId || 0;
    
    // Set view-only mode if opening from "Assigned to Others" tab
    this.isTaskModalViewOnly = false;
    
    // Show the modal
    this.showTaskDetailsModal = true;
    
    // Prevent body scroll
    document.body.style.overflow = 'hidden';
  }
  
  // Open task details modal in normal (non-view-only) mode — used for completed tasks in "Assigned to Others"
  openTaskDetailsModalNormal(task: Task) {
    // Use the assignee's userId so the API loads the correct task data
    const userId = task.assigneeId || '';
    const categoryId = task.categoryId || this.getCategoryIdFromTask(task);

    this.selectedTaskIdForModal = task.id;
    this.selectedUserIdForModal = userId;
    this.selectedCategoryIdForModal = categoryId || 0;
    this.isTaskModalViewOnly = false; // Editable mode
    this.showTaskDetailsModal = true;
    document.body.style.overflow = 'hidden';
  }

  // Approve a completed task from "Assigned to Others" listing
  approveTask(task: Task): void {
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    this.api.executeTimer({ taskId: task.id, userId, action: 'APPROVED' }).subscribe({
      next: () => {
        this.toasterService.showSuccess('Approved', 'Task approved successfully');
        this.loadActiveTasks();
      },
      error: () => {
        this.toasterService.showError('Error', 'Failed to approve task');
      }
    });
  }

  // Helper method to get category ID from task
  private getCategoryIdFromTask(task: Task): number {
    // Try to find the category ID from the task categories list
    const category = this.allDepartmentList.find(cat => cat.categoryName === task.category);
    if (category) {
      return category.categoryId;
    }
    
    // Try from favourites list
    const favCategory = this.favouriteList.find(cat => cat.categoryName === task.category);
    if (favCategory) {
      return favCategory.categoryId;
    }
    
    // Try from department list
    const deptCategory = this.departmentList.find(cat => cat.categoryName === task.category);
    if (deptCategory) {
      return deptCategory.categoryId;
    }
    
    // Try to find from myTasksList or assignedByMeList
    const taskData = [...this.myTasksList, ...this.assignedByMeList].find(t => t.taskId === task.id);
    if (taskData && taskData.taskCategory) {
      // Find category ID by category name
      const cat = this.allDepartmentList.find(c => c.categoryName === taskData.taskCategory);
      if (cat) return cat.categoryId;
    }
    
    console.warn('Could not find category ID for task:', task.category);
    return 0;
  }
  
  // Helper method to map UI status values to backend status values
  private mapUIStatusToBackendStatus(uiStatus: string): string {
    const statusMap: { [key: string]: string } = {
      'pause': 'PAUSED',
      'running': 'RUNNING',
      'not-started': 'NOT STARTED',
      'not-closed': 'NOT CLOSED',
      'completed': 'COMPLETED',
      'closed': 'CLOSED'
    };
    
    const normalizedStatus = uiStatus?.toLowerCase().trim() || 'not-started';
    const mappedStatus = statusMap[normalizedStatus];
    
    if (mappedStatus) {
      console.log(`Status mapping: UI "${uiStatus}" -> Backend "${mappedStatus}"`);
      return mappedStatus;
    }
    
    // If no mapping found, uppercase the status
    console.warn(`No status mapping found for "${uiStatus}", using uppercase`);
    return uiStatus?.toUpperCase() || 'NOT STARTED';
  }
  
  // Helper method to bind data from task list when API fails
  private bindTaskListData(task: Task) {
    this.selectedTaskId = task.id?.toString() || '';
    this.selectedTaskCategory = task.category;
    this.editableTaskTitle = task.title;
    this.editableTaskDescription = task.description || '';
    this.selectedTaskProgress = task.progress || 0;
    this.taskProgress = this.selectedTaskProgress;
    this.selectedTaskRunningTimer = task.loggedHours;
    this.selectedTaskTotalHours = task.totalHours;
    
    // Bind metadata fields from task object
    this.selectedTaskStartDate = task.startDate || '';
    this.selectedTaskEndDate = ''; // Not available in task list
    this.selectedProjectId = ''; // Not available in task list
    this.selectedTaskEstimatedHours = 0; // Not available in task list
    
    console.log('Fallback: Bound task data from task list');
  }

  closeTaskDetailsModal() {
    this.showTaskDetailsModal = false;
    this.isTaskModalViewOnly = false;
    document.body.style.overflow = 'auto';
    // Clear taskId query param so refresh does not reopen the modal
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }
  
  // Handle task updated event from modal
  onTaskUpdatedFromModal(taskData: any) {
    console.log('Task updated from modal:', taskData);
    // Reload active tasks to refresh the list
    this.loadActiveTasks();
    // Recheck AUTO CLOSED count after task update
    this.checkAutoClosedTasksCount();
  }
  
  // Handle task paused event from modal
  onTaskPausedFromModal(taskId: number) {
    console.log('Task paused from modal:', taskId);
    // Reload active tasks to refresh the listing
    this.loadActiveTasks();
  }
  
  // Handle task resumed event from modal
  onTaskResumedFromModal(taskId: number) {
    console.log('Task resumed from modal:', taskId);
    // Reload active tasks to refresh the listing
    this.loadActiveTasks();
  }
  
  // Handle task stopped event from modal
  onTaskStoppedFromModal(taskId: number) {
    console.log('Task stopped from modal:', taskId);
    // Reload active tasks to refresh the listing
    this.loadActiveTasks();
    // Keep modal open - don't close it
  }

  // ===== Log Time Popup (rendered at my-task level to escape stacking context) =====
  showLogTimePopup = false;
  logTimeDate = '';
  logTimeStartTime = '09:00 AM';
  logTimeEndTime = '11:30 AM';
  logTimeTotalMinutes = 150;
  logTimeTotalDisplay = '02:30';
  logTimeEditValue = '02:30';
  isEditingLogTime = false;
  private logTimeTaskId = 0;
  private logTimeUserId = '';
  private logTimeTimeLogId = 0;
  logTimeStatus = '';
  private logTimeOriginalMinutes = 0;

  onShowLogTime(data: any) {
    if (!data) { this.showLogTimePopup = false; return; }
    this.logTimeTaskId = data.taskId;
    this.logTimeUserId = data.userId;
    this.logTimeDate = data.date;
    this.logTimeStartTime = data.startTime || '09:00 AM';
    this.logTimeEndTime = data.endTime || '11:30 AM';
    this.logTimeTotalMinutes = data.totalMinutes || 0;
    this.logTimeOriginalMinutes = data.totalMinutes || 0;
    this.logTimeTotalDisplay = data.totalDisplay || '00:00';
    this.logTimeEditValue = data.totalDisplay || '00:00';
    this.logTimeTimeLogId = data.timeLogId || 0;
    this.logTimeStatus = data.status || 'AUTO CLOSED';
    this.isEditingLogTime = false;
    this.showLogTimePopup = true;
  }

  closeLogTimePopup() {
    this.showLogTimePopup = false;
  }

  onLogTimeStartEndChange() {
    try {
      const parseTime = (t: string) => {
        const [time, period] = t.trim().split(' ');
        let [h, m] = time.split(':').map(Number);
        if (period?.toUpperCase() === 'PM' && h !== 12) h += 12;
        if (period?.toUpperCase() === 'AM' && h === 12) h = 0;
        return h * 60 + m;
      };
      const diff = parseTime(this.logTimeEndTime) - parseTime(this.logTimeStartTime);
      if (diff > 0) {
        // Cap at original minutes — user can only decrease
        const capped = Math.min(diff, this.logTimeOriginalMinutes);
        this.logTimeTotalMinutes = capped;
        this.logTimeTotalDisplay = `${String(Math.floor(capped / 60)).padStart(2, '0')}:${String(capped % 60).padStart(2, '0')}`;
        this.logTimeEditValue = this.logTimeTotalDisplay;
      }
    } catch (e) {}
  }

  startEditLogTime() { this.isEditingLogTime = true; }

  confirmEditLogTime() {
    const parts = this.logTimeEditValue.split(':');
    if (parts.length === 2) {
      const h = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      if (!isNaN(h) && !isNaN(m) && h >= 0 && m >= 0 && m <= 59) {
        const newMinutes = h * 60 + m;
        if (newMinutes > this.logTimeOriginalMinutes) {
          this.toasterService.showError('Invalid Time', 'You can only reduce the time, not increase it');
          this.logTimeEditValue = this.logTimeTotalDisplay;
          this.isEditingLogTime = false;
          return;
        }
        this.logTimeTotalMinutes = newMinutes;
        this.logTimeTotalDisplay = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      }
    }
    this.isEditingLogTime = false;
  }

  submitLogTime() {
    // Always re-parse the current display value to catch any unconfirmed edits
    const currentDisplay = this.isEditingLogTime ? this.logTimeEditValue : this.logTimeTotalDisplay;
    const parts = currentDisplay.split(':');
    if (parts.length === 2) {
      const h = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      if (!isNaN(h) && !isNaN(m) && m >= 0 && m <= 59) {
        const parsed = h * 60 + m;
        if (parsed > this.logTimeOriginalMinutes) {
          this.toasterService.showError('Invalid Time', 'You can only reduce the time, not increase it');
          this.logTimeEditValue = this.logTimeTotalDisplay;
          this.isEditingLogTime = false;
          return;
        }
        this.logTimeTotalMinutes = parsed;
      }
    }
    this.isEditingLogTime = false;

    if (!this.logTimeTimeLogId) {
      this.toasterService.showError('Error', 'Time log ID not found');
      return;
    }
    if (this.logTimeTotalMinutes > this.logTimeOriginalMinutes) {
      this.toasterService.showError('Invalid Time', 'You can only reduce the time, not increase it');
      return;
    }

    // AUTO CLOSED time was set by the system (punch machine / nightly job), NOT
    // by the user stopping their timer — so it often includes hours they were
    // not actually working. If they hit Save WITHOUT reducing it, make them
    // consciously confirm the full duration instead of blindly accepting it.
    const unchanged = this.logTimeTotalMinutes === this.logTimeOriginalMinutes;
    if (unchanged && (this.logTimeStatus || '').toUpperCase().includes('AUTO')) {
      Swal.fire({
        title: 'Is this time correct?',
        html:
          `This task was <b>auto-closed by the system</b> — the timer was not stopped by you, ` +
          `so <b>${this.logTimeTotalDisplay}</b> may include time you were not actually working.<br><br>` +
          `Please check the duration. If you worked less, reduce it before saving.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: `Yes, ${this.logTimeTotalDisplay} is correct`,
        cancelButtonText: 'Let me edit the time',
        confirmButtonColor: '#138271',
        cancelButtonColor: '#f59e0b',
        reverseButtons: true,
        // the Log Time overlay sits at z-index 200000, above the global
        // .swal2-container (100005) — lift this dialog above the popup
        customClass: { container: 'swal-above-logtime' }
      }).then((result) => {
        if (result.isConfirmed) {
          this.saveLogTime();
        } else {
          // put them straight into edit mode on the total field
          this.isEditingLogTime = true;
        }
      });
      return;
    }

    this.saveLogTime();
  }

  /** Actual save call — reached directly when the user reduced the time, or
   *  via the confirmation dialog when saving an unchanged auto-closed value. */
  private saveLogTime() {
    const currentUser = this.sessionService.getCurrentUser();
    const sessionUserId = currentUser?.empId || currentUser?.employeeId || this.logTimeUserId;
    this.api.decreaseTimeLog({ timeLogId: this.logTimeTimeLogId, newMinutes: this.logTimeTotalMinutes, userId: sessionUserId }).subscribe({
      next: (response: any) => {
        if (response && response.success) {
          this.toasterService.showSuccess('Success', 'Time logged successfully');
          this.showLogTimePopup = false;
          this.loadActiveTasks();
        } else {
          this.toasterService.showError('Error', response?.message || 'Failed to log time');
        }
      },
      error: () => {
        this.toasterService.showError('Error', 'Failed to log time');
      }
    });
  }

  // Save task changes method
  saveTaskChanges() {
    if (!this.selectedTask) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }
    
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user');
      return;
    }
    
    // Validate required fields
    if (!this.editableTaskTitle || this.editableTaskTitle.trim() === '') {
      this.toasterService.showError('Validation Error', 'Task title is required');
      return;
    }
    
    // Get category ID
    const categoryId = this.selectedTask.categoryId || this.getCategoryIdFromTask(this.selectedTask) || 0;
    
    // Convert estimated hours to number
    const estimatedHoursValue = parseFloat(this.selectedTaskEstimatedHours?.toString() || '0') || 0;
    
    console.log('Estimated Hours Debug:', {
      raw: this.selectedTaskEstimatedHours,
      type: typeof this.selectedTaskEstimatedHours,
      converted: estimatedHoursValue
    });
    
    // Build the save request with all fields from the modal
    const saveRequest: TaskSaveDto = {
      taskId: parseInt(this.selectedTaskId) || this.selectedTask.id,
      categoryId: categoryId,
      taskTitle: this.editableTaskTitle.trim(),
      description: this.editableTaskDescription?.trim() || '',
      projectId: parseInt(this.selectedProjectId) || 0,
      departmentId: 0, // Will be derived from category on backend
      count: 0,
      dailyCount: 0,
      targetDate: this.selectedTaskEndDate || undefined,
      startDate: this.selectedTaskStartDate || undefined,
      progress: this.taskProgress,
      estimatedHours: estimatedHoursValue,
      status: this.mapUIStatusToBackendStatus(this.selectedTaskDetailStatus),
      createdBy: userId,
      assignees: [this.selectedTask.assigneeId || userId],
      customFields: this.selectedCustomFields.map(field => {
        let fieldValue = field.value?.toString() || '';
        
        // For dropdown fields, ensure we're sending the selected value
        if (field.type === 'dropdown' && field.value) {
          // The value is already the selected option from the dropdown
          fieldValue = field.value.toString();
        }
        
        return {
          fieldId: field.fieldId || 0,
          value: fieldValue
        };
      })
    };
    
    console.log('Saving task changes:', saveRequest);
    
    // Call SaveTaskBulk API
    this.api.saveTaskBulk(saveRequest).subscribe({
      next: (response: any) => {
        console.log('Task saved successfully:', response);
        
        if (response && response.success) {
          this.toasterService.showSuccess('Task Saved', 'Your changes have been saved successfully!');
          
          // Update local task object
          if (this.selectedTask) {
            this.selectedTask.title = this.editableTaskTitle;
            this.selectedTask.description = this.editableTaskDescription;
            this.selectedTask.progress = this.taskProgress;
          }
          
          // Reload active tasks to reflect changes
          this.loadActiveTasks();
          
          // Optionally reload task details
          if (this.selectedTask) {
            const categoryIdForReload = this.selectedTask.categoryId || this.getCategoryIdFromTask(this.selectedTask);
            this.api.getTaskById(this.selectedTask.id, userId, categoryIdForReload || 0).subscribe({
              next: (taskResponse: any) => {
                if (taskResponse && taskResponse.success && taskResponse.data) {
                  console.log('Task details reloaded after save');
                }
              },
              error: (error: any) => {
                console.error('Error reloading task details:', error);
              }
            });
          }
        } else {
          this.toasterService.showError('Save Failed', response?.message || 'Failed to save task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error saving task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while saving the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  // Task timer controls for details modal
  pauseSelectedTask() {
    if (this.selectedTask) {
      this.selectedTask.status = 'PAUSED';
    }
  }

  stopSelectedTask() {
    if (this.selectedTask) {
      this.selectedTask.status = 'NOT STARTED';
    }
  }

  editSelectedTaskTime() {
    // Implement time editing functionality
    console.log('Edit time for task:', this.selectedTask?.title);
  }

  // New methods for task status and edit mode
  setTaskStatus(status: 'continuous' | 'closed') {
    this.selectedTaskStatus = status;
    if (this.selectedTask) {
      this.selectedTask.status = status === 'continuous' ? 'RUNNING' : 'COMPLETED';
    }
  }

  toggleEditMode() {
    this.editMode = !this.editMode;
    console.log('Edit mode toggled:', this.editMode);
  }

  resetForm() {
    this.newTask = {
      name: '',
      description: '',
      assignee: '',
      assignees: [], // Clear multi-select assignees
      type: 'single',
      date: '',
      estimatedHours: 0,
      subtasks: []
    };
  }

  addSubtask() {
    const newSubtask: Subtask = {
      id: Date.now(),
      name: '',
      completed: false,
      estimatedHours: 0,
      isRunning: false,
      timeSpent: 0
    };
    this.newTask.subtasks.push(newSubtask);
  }

  removeSubtask(index: number) {
    this.newTask.subtasks.splice(index, 1);
  }

  startSubtaskTimer(subtaskId: number) {
    const subtask = this.newTask.subtasks.find(s => s.id === subtaskId);
    if (subtask) {
      subtask.isRunning = true;
      // Stop other running subtasks
      this.newTask.subtasks.forEach(s => {
        if (s.id !== subtaskId) {
          s.isRunning = false;
        }
      });
    }
  }

  pauseSubtaskTimer(subtaskId: number) {
    const subtask = this.newTask.subtasks.find(s => s.id === subtaskId);
    if (subtask) {
      subtask.isRunning = false;
    }
  }

  stopSubtaskTimer(subtaskId: number) {
    const subtask = this.newTask.subtasks.find(s => s.id === subtaskId);
    if (subtask) {
      subtask.isRunning = false;
      subtask.timeSpent = 0;
    }
  }

  saveAsDraft() {
    console.log('Save as draft:', this.newTask);
  }

  createTask() {
    // Validate required fields
    if (!this.newTask.name || this.newTask.assignees.length === 0) {
      alert('Please fill in all required fields (Task Name and at least one Assignee)');
      return;
    }

    console.log('Create task with multiple assignees:', {
      ...this.newTask,
      assigneeCount: this.newTask.assignees.length,
      assigneeIds: this.newTask.assignees
    });

    // TODO: Implement API call to create task with multiple assignees
    // The backend should handle creating task entries for each assignee
    
    this.closeCreateTaskModal();
  }

  updateProgress(event: any) {
    if (this.selectedTask) {
      this.selectedTask.progress = parseInt(event.target.value);
    }
  }

  // Custom Fields Methods
  openCustomFieldsModal() {
    this.showCustomFieldsModal = true;
    document.body.style.overflow = 'hidden';
  }

  closeCustomFieldsModal() {
    this.showCustomFieldsModal = false;
    document.body.style.overflow = 'auto';
  }

  // Add Field Modal Methods
  openAddFieldModal() {
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Get category ID from selected task
    if (!this.selectedTask) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }
    
    const categoryId = this.selectedTask.categoryId || this.getCategoryIdFromTask(this.selectedTask);
    
    if (!categoryId) {
      this.toasterService.showError('Error', 'No task category selected');
      return;
    }

    // Load custom mapped fields from API
    this.api.getCustomMappedFields(userId, categoryId).subscribe({
      next: (response: any) => {
        if (response && response.success && response.data) {
          this.availableCustomFields = response.data.map((field: any) => ({
            key: field.fieldName?.toLowerCase().replace(/\s+/g, '_') || `field_${field.fieldId}`,
            label: field.fieldName || 'Custom Field',
            type: this.mapFieldType(field.fieldType),
            description: `${field.fieldName} field`,
            options: field.options || [],
            fieldId: field.fieldId,
            isMapped: field.isMapped || 'N'
          }));
          
          // Initialize temp selection with already mapped fields (isMapped: 'Y')
          this.tempSelectedFields = this.availableCustomFields
            .filter(f => f.isMapped === 'Y')
            .map(f => f.key);
          
          console.log('Custom Mapped Fields loaded:', this.availableCustomFields.length, 'fields');
          console.log('Already mapped fields:', this.tempSelectedFields);
          
          // Show modal
          this.showAddFieldModal = true;
          document.body.style.overflow = 'hidden';
        } else if (response && Array.isArray(response)) {
          // Handle direct array response
          this.availableCustomFields = response.map((field: any) => ({
            key: field.fieldName?.toLowerCase().replace(/\s+/g, '_') || `field_${field.fieldId}`,
            label: field.fieldName || 'Custom Field',
            type: this.mapFieldType(field.fieldType),
            description: `${field.fieldName} field`,
            options: field.options || [],
            fieldId: field.fieldId,
            isMapped: field.isMapped || 'N'
          }));
          
          // Initialize temp selection with already mapped fields
          this.tempSelectedFields = this.availableCustomFields
            .filter(f => f.isMapped === 'Y')
            .map(f => f.key);
          
          console.log('Custom Mapped Fields loaded (direct array):', this.availableCustomFields.length, 'fields');
          
          // Show modal
          this.showAddFieldModal = true;
          document.body.style.overflow = 'hidden';
        }
      },
      error: (error: any) => {
        console.error('Error loading custom mapped fields:', error);
        this.toasterService.showError('Error', 'Failed to load custom fields. Please try again.');
      }
    });
  }

  closeAddFieldModal() {
    this.showAddFieldModal = false;
    this.tempSelectedFields = [];
    document.body.style.overflow = 'auto';
  }

  isFieldSelected(fieldKey: string): boolean {
    return this.selectedCustomFields.some(field => field.key === fieldKey);
  }

  isFieldMapped(fieldKey: string): boolean {
    const field = this.availableCustomFields.find(f => f.key === fieldKey);
    return field?.isMapped === 'Y';
  }

  toggleFieldSelection(fieldKey: string) {
    const index = this.tempSelectedFields.indexOf(fieldKey);
    if (index > -1) {
      this.tempSelectedFields.splice(index, 1);
    } else {
      this.tempSelectedFields.push(fieldKey);
    }
  }

  isFieldChecked(fieldKey: string): boolean {
    return this.tempSelectedFields.includes(fieldKey);
  }

  applySelectedFields() {
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Get category ID from selected task
    if (!this.selectedTask) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }
    
    const categoryId = this.selectedTask.categoryId || this.getCategoryIdFromTask(this.selectedTask);
    
    if (!categoryId) {
      this.toasterService.showError('Error', 'No task category selected');
      return;
    }

    // Get field IDs from temp selected fields
    const fieldIds: number[] = [];
    this.tempSelectedFields.forEach(fieldKey => {
      const field = this.availableCustomFields.find(f => f.key === fieldKey);
      if (field && field.fieldId) {
        fieldIds.push(field.fieldId);
      }
    });

    if (fieldIds.length === 0) {
      this.toasterService.showError('Error', 'No fields selected');
      return;
    }

    // Prepare request
    const request: any = {
      categoryId: categoryId,
      fieldIds: fieldIds,
      userId: userId
    };

    console.log('Saving task field mapping with request:', request);

    // Call API to save field mapping
    this.api.saveTaskFieldMapping(request).subscribe({
      next: (response: any) => {
        console.log('Save task field mapping API response:', response);
        
        if (response && response.success) {
          console.log('Task field mapping saved successfully');
          
          // Add newly selected fields to UI
          this.tempSelectedFields.forEach(fieldKey => {
            if (!this.isFieldSelected(fieldKey)) {
              const field = this.availableCustomFields.find(f => f.key === fieldKey);
              if (field) {
                const newField = { ...field, value: field.type === 'number' ? 0 : '' };
                this.selectedCustomFields.push(newField);
              }
            }
          });

          // Remove unselected fields from UI
          this.selectedCustomFields = this.selectedCustomFields.filter(field =>
            this.tempSelectedFields.includes(field.key)
          );

          // Show success toaster
          this.toasterService.showSuccess('Fields Updated', 'Task field mapping saved successfully!');
          
          // Close modal
          this.closeAddFieldModal();
          
          console.log('Applied fields:', this.selectedCustomFields);
        } else {
          console.error('Failed to save task field mapping:', response?.message);
          this.toasterService.showError('Save Failed', response?.message || 'Failed to save field mapping. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error saving task field mapping:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while saving field mapping.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  selectCustomField(field: CustomField) {
    if (!this.isFieldSelected(field.key)) {
      const newField = { ...field, value: field.type === 'number' ? 0 : '' };
      this.selectedCustomFields.push(newField);
    }
  }

  removeCustomField(fieldKey: string) {
    this.selectedCustomFields = this.selectedCustomFields.filter(field => field.key !== fieldKey);
  }

  applyCustomFields() {
    this.closeCustomFieldsModal();
    // Custom fields are already added to selectedCustomFields array
    console.log('Applied custom fields:', this.selectedCustomFields);
  }

  getFieldIcon(type: string): string {
    switch (type) {
      case 'text': return 'font';
      case 'number': return 'hashtag';
      case 'dropdown': return 'list';
      case 'textarea': return 'align-left';
      default: return 'tag';
    }
  }

  // Files Tab Method (subtasks tab removed)
  setActiveSubtaskTab(tab: 'files') {
    this.activeSubtaskTab = tab;
  }

  // Sidebar Tab Methods
  setActiveSidebarTab(tab: 'comments' | 'history') {
    this.activeSidebarTab = tab;
    
    // Load activity when switching to history tab
    if (tab === 'history' && this.selectedTask) {
      this.loadActivity(this.selectedTask.id);
    }
  }

  // Detailed Subtask Timer Methods
  startSubtaskDetailedTimer(subtaskId: number) {
    const subtask = this.detailedSubtasks.find(s => s.id === subtaskId);
    if (subtask && !subtask.isRunning) {
      // Stop other running subtasks
      this.detailedSubtasks.forEach(s => {
        if (s.id !== subtaskId && s.isRunning) {
          this.pauseSubtaskDetailedTimer(s.id);
        }
      });

      subtask.isRunning = true;
      subtask.startTime = new Date();

      // Add activity log
      this.addActivityLog({
        type: 'timer_start',
        description: `Started working on "${subtask.name}"`,
        user: 'Alex Chen',
        details: { subtaskId: subtask.id, subtaskName: subtask.name }
      });
    }
  }

  pauseSubtaskDetailedTimer(subtaskId: number) {
    const subtask = this.detailedSubtasks.find(s => s.id === subtaskId);
    if (subtask && subtask.isRunning && subtask.startTime) {
      const duration = (new Date().getTime() - subtask.startTime.getTime()) / (1000 * 60 * 60); // hours
      subtask.isRunning = false;
      subtask.timeSpent += duration;
      subtask.totalLoggedTime += duration;

      // Add activity log
      this.addActivityLog({
        type: 'timer_pause',
        description: `Paused timer for "${subtask.name}"`,
        user: 'Alex Chen',
        duration: this.formatDuration(duration),
        details: { subtaskId: subtask.id, subtaskName: subtask.name }
      });

      subtask.startTime = undefined;
    }
  }

  stopSubtaskDetailedTimer(subtaskId: number) {
    const subtask = this.detailedSubtasks.find(s => s.id === subtaskId);
    if (subtask) {
      if (subtask.isRunning && subtask.startTime) {
        const duration = (new Date().getTime() - subtask.startTime.getTime()) / (1000 * 60 * 60); // hours
        subtask.totalLoggedTime += duration;
      }

      subtask.isRunning = false;
      subtask.timeSpent = 0;
      subtask.startTime = undefined;

      // Add activity log
      this.addActivityLog({
        type: 'timer_stop',
        description: `Stopped timer for "${subtask.name}"`,
        user: 'Alex Chen',
        details: { subtaskId: subtask.id, subtaskName: subtask.name }
      });
    }
  }

  toggleSubtaskCompletion(subtaskId: number) {
    const subtask = this.detailedSubtasks.find(s => s.id === subtaskId);
    if (subtask) {
      subtask.completed = !subtask.completed;

      if (subtask.completed && subtask.isRunning) {
        this.stopSubtaskDetailedTimer(subtaskId);
      }

      // Add activity log
      this.addActivityLog({
        type: 'subtask_complete',
        description: subtask.completed ? `Completed subtask "${subtask.name}"` : `Reopened subtask "${subtask.name}"`,
        user: 'Alex Chen',
        duration: subtask.completed ? this.formatDuration(subtask.totalLoggedTime) : undefined,
        details: { subtaskId: subtask.id, subtaskName: subtask.name }
      });
    }
  }

  // Comment Methods
  newComment = '';

  addComment() {
    if (!this.newComment.trim()) {
      return;
    }

    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }

    // Get task ID from selected task
    const taskId = this.selectedTask?.id;
    if (!taskId) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }

    // Prepare comment DTO
    const commentDto: TaskCommentDto = {
      commentId: 0, // 0 for new comment
      taskId: taskId,
      userId: userId,
      comments: this.newComment.trim(),
      submittedOn: new Date().toISOString(),
      empName: currentUser?.employeeName || currentUser?.name || '',
      profileImage: currentUser?.profileImage || undefined,
      profileImageBase64: currentUser?.profileImageBase64 || undefined
    };

    // Call API to save comment
    this.api.saveComment(commentDto).subscribe({
      next: (response: any) => {
        if (response && response.success) {
          // Log the comment activity
          this.logTaskAction('comment_added', {
            comment: this.newComment.trim(),
            taskTitle: this.selectedTask?.title
          });

          // Clear the input
          this.newComment = '';
          
          // Show success message
          this.toasterService.showSuccess('Comment Added', 'Your comment has been saved successfully');
          
          // Reload comments to show the new comment
          if (taskId) {
            this.loadComments(taskId);
          }
          
          console.log('Comment saved successfully:', response);
        } else {
          this.toasterService.showError('Failed', response?.message || 'Failed to save comment');
        }
      },
      error: (error: any) => {
        console.error('Error saving comment:', error);
        this.toasterService.showError('Error', 'Failed to save comment. Please try again.');
      }
    });
  }

  // Helper method to get initials from name
  getInitials(name: string): string {
    if (!name) return '??';
    const parts = name.trim().split(' ');
    if (parts.length === 1) {
      return parts[0].substring(0, 2).toUpperCase();
    }
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  // Helper method to get relative time (e.g., "2h ago", "45m ago")
  getTimeAgo(date: string | Date): string {
    const now = new Date();
    const commentDate = new Date(date);
    const diffMs = now.getTime() - commentDate.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    
    // Format as date if older than 7 days
    return commentDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  // Helper method to get activity icon based on description
  getActivityIconFromDescription(description: string): string {
    const desc = description.toLowerCase();
    if (desc.includes('timer started') || desc.includes('timer start')) return 'fa-play';
    if (desc.includes('timer paused') || desc.includes('timer pause')) return 'fa-pause';
    if (desc.includes('timer stopped') || desc.includes('timer stop')) return 'fa-stop';
    if (desc.includes('file uploaded') || desc.includes('file upload')) return 'fa-file-upload';
    if (desc.includes('comment added') || desc.includes('comment')) return 'fa-comment';
    if (desc.includes('task created') || desc.includes('created')) return 'fa-plus-circle';
    if (desc.includes('auto-paused')) return 'fa-pause-circle';
    if (desc.includes('status change') || desc.includes('updated')) return 'fa-edit';
    return 'fa-circle';
  }

  // Helper method to get activity color based on description
  getActivityColorFromDescription(description: string): string {
    const desc = description.toLowerCase();
    if (desc.includes('timer started') || desc.includes('timer start')) return '#10b981'; // green
    if (desc.includes('timer paused') || desc.includes('timer pause')) return '#f59e0b'; // orange
    if (desc.includes('timer stopped') || desc.includes('timer stop')) return '#ef4444'; // red
    if (desc.includes('file uploaded') || desc.includes('file upload')) return '#3b82f6'; // blue
    if (desc.includes('comment added') || desc.includes('comment')) return '#8b5cf6'; // purple
    if (desc.includes('task created') || desc.includes('created')) return '#10b981'; // green
    if (desc.includes('auto-paused')) return '#f59e0b'; // orange
    if (desc.includes('status change') || desc.includes('updated')) return '#6366f1'; // indigo
    return '#6b7280'; // gray
  }

  // Activity Log Methods
  addActivityLog(activity: any) {
    // Activity logs are now loaded from API via loadActivity()
    // This method is kept for backward compatibility but does nothing
    console.log('Activity log action (will be synced from API):', activity);
  }

  // Enhanced activity logging for task actions
  logTaskAction(action: string, details?: any) {
    let description = '';
    let type: ActivityLog['type'] = 'task_update';

    switch (action) {
      case 'status_change':
        description = `Changed task status to "${details.newStatus}"`;
        type = 'status_change';
        break;
      case 'progress_update':
        description = `Updated task progress to ${details.progress}%`;
        type = 'task_update';
        break;
      case 'timer_start':
        description = 'Started task timer';
        type = 'timer_start';
        break;
      case 'timer_pause':
        description = 'Paused task timer';
        type = 'timer_pause';
        break;
      case 'timer_stop':
        description = 'Stopped task timer';
        type = 'timer_stop';
        break;
      case 'comment_added':
        description = `Added comment: "${details.comment}"`;
        type = 'comment';
        break;
      default:
        description = `Performed action: ${action}`;
    }

    this.addActivityLog({
      type,
      description,
      user: 'Current User', // In real app, get from auth service
      details
    });
  }

  formatDuration(hours: number): string {
    const totalMinutes = Math.round(hours * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;

    if (h === 0) {
      return `${m}m`;
    } else if (m === 0) {
      return `${h}h`;
    } else {
      return `${h}h ${m}m`;
    }
  }

  formatHours(hours: number): string {
    // Always display in hours format (e.g., 0.5h, 1.5h, 2.0h)
    return hours.toFixed(1) + 'h';
  }
  // Format minutes from backend - if < 60 show as minutes, else convert to HH:MM
  formatMinutesToTime(minutes: number): string {
    if (!minutes || minutes === 0) {
      return '00:00';
    }
    
    const hours = Math.floor(minutes / 60);
    const mins = Math.round(minutes % 60);
    
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }

  // ── Weekly chart helpers ─────────────────────────────────────────────────

  /** Format decimal hours → HH:MM string (e.g. 6.75 → "06:45") */
  formatAvgHours(hours: number): string {
    if (!hours) return '00:00';
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  /**
   * Convert a 24h time string (HH:mm or HH:mm:ss) to 12-hour format.
   * e.g. "14:03:36" → "02:03 PM",  "09:05:00" → "09:05 AM"
   */
  formatTo12Hour(time: string): string {
    if (!time) return '--:--';
    const parts = time.split(':');
    if (parts.length < 2) return time;
    let hours = parseInt(parts[0], 10);
    const minutes = parts[1].padStart(2, '0');
    if (isNaN(hours)) return time;
    const period = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12; // convert 0 → 12, 13 → 1, etc.
    return `${String(hours).padStart(2, '0')}:${minutes} ${period}`;
  }

  /** Weekly total hours (sum of all 7 days) */
  get weeklyTotal(): number {
    if (!this.weeklyHours?.length) return 0;
    return this.weeklyHours.reduce((s: number, d: any) => s + (d.loggedHours ?? 0), 0);
  }

  /** Peak day hours */
  get weeklyPeak(): number {
    if (!this.weeklyHours?.length) return 0;
    return Math.max(...this.weeklyHours.map((d: any) => d.loggedHours ?? 0));
  }

  /** Number of days with any logged hours */
  get weeklyActiveDays(): number {
    if (!this.weeklyHours?.length) return 0;
    return this.weeklyHours.filter((d: any) => (d.loggedHours ?? 0) > 0).length;
  }

  /**
   * Trend: compare second half of week vs first half.
   * Positive = improving, negative = declining.
   */
  get weeklyTrend(): number {
    if (!this.weeklyHours || this.weeklyHours.length < 2) return 0;
    const mid = Math.floor(this.weeklyHours.length / 2);
    const first = this.weeklyHours.slice(0, mid).reduce((s: number, d: any) => s + (d.loggedHours ?? 0), 0);
    const second = this.weeklyHours.slice(mid).reduce((s: number, d: any) => s + (d.loggedHours ?? 0), 0);
    return second - first;
  }

  /** Trend label showing percentage change */
  get weeklyTrendLabel(): string {
    if (!this.weeklyHours || this.weeklyHours.length < 2) return '—';
    const mid = Math.floor(this.weeklyHours.length / 2);
    const first = this.weeklyHours.slice(0, mid).reduce((s: number, d: any) => s + (d.loggedHours ?? 0), 0);
    const second = this.weeklyHours.slice(mid).reduce((s: number, d: any) => s + (d.loggedHours ?? 0), 0);
    if (first === 0) return second > 0 ? '+100%' : '0%';
    const pct = Math.round(((second - first) / first) * 100);
    return (pct >= 0 ? '+' : '') + pct + '%';
  }

  private readonly CHART_W = 340;
  private readonly CHART_H = 112;
  private readonly CHART_PAD_X = 38;     // left: enough room for "18" label + tick
  private readonly CHART_PAD_RIGHT = 10; // right: stop short of edge so labels fit
  private readonly CHART_PAD_TOP = 10;   // top: aligns with 24h tick
  private readonly CHART_PAD_BOTTOM = 16; // bottom: baseline at y=96

  /** Fixed max = 24h */
  getChartMax(): number {
    return 24;
  }

  private getChartPlotHeight(): number {
    return this.CHART_H - this.CHART_PAD_TOP - this.CHART_PAD_BOTTOM;
  }

  private getChartPoints(): Array<{ x: number; y: number }> {
    if (!this.weeklyHours?.length) return [];
    const max = this.getChartMax();
    const plotW = this.CHART_W - this.CHART_PAD_X - this.CHART_PAD_RIGHT;
    const step = plotW / (this.weeklyHours.length - 1 || 1);
    const plotH = this.getChartPlotHeight();
    const baseline = this.CHART_H - this.CHART_PAD_BOTTOM; // y=96
    return this.weeklyHours.map((d: any, i: number) => ({
      x: +(this.CHART_PAD_X + i * step).toFixed(1),
      y: +(baseline - ((d.loggedHours ?? 0) / max) * plotH).toFixed(1),
    }));
  }

  /** Smooth cubic bezier path for the line chart */
  getChartPolyline(): string {
    const pts = this.getChartPoints();
    if (!pts.length) return '';
    if (pts.length === 1) return `${pts[0].x},${pts[0].y}`;
    // Build smooth curve using catmull-rom → cubic bezier conversion
    let d = `M ${pts[0].x},${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(i - 1, 0)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(i + 2, pts.length - 1)];
      const tension = 0.4;
      const cp1x = p1.x + (p2.x - p0.x) * tension;
      const cp1y = p1.y + (p2.y - p0.y) * tension;
      const cp2x = p2.x - (p3.x - p1.x) * tension;
      const cp2y = p2.y - (p3.y - p1.y) * tension;
      d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x},${p2.y}`;
    }
    return d;
  }

  /** SVG filled-area path below the smooth curve */
  getChartFillPath(): string {
    const pts = this.getChartPoints();
    if (!pts.length) return '';
    const baseline = this.CHART_H - this.CHART_PAD_BOTTOM;
    let d = `M ${pts[0].x},${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(i - 1, 0)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(i + 2, pts.length - 1)];
      const tension = 0.4;
      const cp1x = p1.x + (p2.x - p0.x) * tension;
      const cp1y = p1.y + (p2.y - p0.y) * tension;
      const cp2x = p2.x - (p3.x - p1.x) * tension;
      const cp2y = p2.y - (p3.y - p1.y) * tension;
      d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x},${p2.y}`;
    }
    const last = pts[pts.length - 1];
    d += ` L ${last.x},${baseline} L ${pts[0].x},${baseline} Z`;
    return d;
  }

  /** Y coordinate for the average dashed line */
  getAvgLineY(): number {
    if (!this.weeklyHours?.length) return 96;
    const max = this.getChartMax();
    const plotH = this.getChartPlotHeight();
    const avg = this.avgDailyHours ?? 0;
    const baseline = this.CHART_H - this.CHART_PAD_BOTTOM;
    return +(baseline - (avg / max) * plotH).toFixed(1);
  }

  /** X position of a point by index (for dot placement) */
  getChartX(i: number): number {
    return this.getChartPoints()[i]?.x ?? 0;
  }

  /** Y position of a point by index */
  getChartY(i: number): number {
    return this.getChartPoints()[i]?.y ?? 0;
  }

  /** X position as % for HTML overlay labels — clamped so labels stay inside container */
  getChartXPercent(i: number): number {
    const raw = +(this.getChartX(i) / this.CHART_W * 100).toFixed(2);
    // Clamp: keep label pill (approx 22% wide) fully inside [0,100]
    return Math.min(Math.max(raw, 13), 87);
  }

  /** Place label below dot when point is near top of chart */
  isChartLabelBelow(i: number): boolean {
    return this.getChartY(i) < this.CHART_PAD_TOP + 14;
  }

  /** Top position as % for HTML overlay labels — always kept inside chart bounds */
  getChartLabelTopPercent(i: number): number {
    const y = this.getChartY(i);
    const LABEL_H_PX = 14;
    let labelY: number;
    if (this.isChartLabelBelow(i)) {
      labelY = y + 6;
    } else {
      labelY = y - 6;
    }
    const maxY = this.CHART_H - LABEL_H_PX - 4;
    labelY = Math.min(labelY, maxY);
    return +(labelY / this.CHART_H * 100).toFixed(2);
  }

  // ─────────────────────────────────────────────────────────────────────────

  // Sort tasks with priority: AUTO CLOSED first, then preserve original order
  sortTasksByPriority(tasks: Task[]): Task[] {
    return tasks.sort((a, b) => {
      // AUTO CLOSED tasks come first
      if (a.status === 'AUTO CLOSED' && b.status !== 'AUTO CLOSED') return -1;
      if (a.status !== 'AUTO CLOSED' && b.status === 'AUTO CLOSED') return 1;
      
      return 0;
    });
  }

  // Format date string for input field (YYYY-MM-DD format)
  formatDateForInput(dateString: string | Date): string {
    if (!dateString) return '';
    try {
      // Convert Date object to string if needed
      const dateStr = dateString instanceof Date ? dateString.toISOString() : dateString;
      
      // Extract just the date part (YYYY-MM-DD) to avoid timezone issues
      // If the date string is like "2024-03-15T00:00:00", extract "2024-03-15"
      const datePart = dateStr.split('T')[0];
      
      // Validate the date format
      if (datePart && /^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        return datePart;
      }
      
      // Fallback: try to parse as Date object
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return '';
      
      // Use UTC methods to avoid timezone shifts
      const year = date.getUTCFullYear();
      const month = String(date.getUTCMonth() + 1).padStart(2, '0');
      const day = String(date.getUTCDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    } catch (e) {
      return '';
    }
  }

  // Get formatted timer for active task (HH:MM:SS format for display)
  getActiveTaskTimer(): string {
    // Return the live timer value that's being updated by the interval
    return this.activeTaskTimer;
  }
  
  getActivityIcon(type: string): string {
    switch (type) {
      case 'timer_start': return 'fa-play-circle';
      case 'timer_pause': return 'fa-pause-circle';
      case 'timer_stop': return 'fa-stop-circle';
      case 'status_change': return 'fa-exchange-alt';
      case 'comment': return 'fa-comment';
      case 'file_upload': return 'fa-file-upload';
      case 'subtask_complete': return 'fa-check-circle';
      case 'task_update': return 'fa-edit';
      default: return 'fa-info-circle';
    }
  }

  getActivityColor(type: string): string {
    switch (type) {
      case 'timer_start': return '#10b981';
      case 'timer_pause': return '#f59e0b';
      case 'timer_stop': return '#ef4444';
      case 'status_change': return '#3b82f6';
      case 'comment': return '#8b5cf6';
      case 'file_upload': return '#06b6d4';
      case 'subtask_complete': return '#059669';
      case 'task_update': return '#6b7280';
      default: return '#9ca3af';
    }
  }

  getRelativeTime(timestamp: Date): string {
    const now = new Date();
    const diffMs = now.getTime() - timestamp.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;

    return timestamp.toLocaleDateString();
  }

  // File Upload Methods
  triggerFileUpload() {
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    if (fileInput) {
      fileInput.click();
    }
  }

  onFileSelected(event: any) {
    const files = event.target.files;
    if (files && files.length > 0) {
      this.handleFiles(files);
      // Clear the input
      event.target.value = '';
    }
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
  }

  onFileDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();

    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      this.handleFiles(files);
    }
  }

  private handleFiles(files: FileList) {
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    // Get taskId from selected task
    const taskId = this.selectedTask ? parseInt(this.selectedTaskId) || this.selectedTask.id : 0;
    
    if (!taskId) {
      this.toasterService.showError('Cannot upload file', 'No task selected');
      return;
    }
    
    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      // Validate file size (10MB limit)
      if (file.size > 10 * 1024 * 1024) {
        this.toasterService.showError('File too large', `File "${file.name}" exceeds 10MB limit`);
        continue;
      }

      // Validate file type
      const allowedTypes = [
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'image/jpeg',
        'image/jpg',
        'image/png'
      ];

      if (!allowedTypes.includes(file.type)) {
        this.toasterService.showError('Invalid file type', `File "${file.name}" is not supported`);
        continue;
      }

      // Show uploading status
      this.toasterService.showSuccess('Uploading', `Uploading ${file.name}...`);

      // Call upload API
      this.api.uploadTimeSheetFile(taskId, userId, file).subscribe({
        next: (response: any) => {
          console.log('File uploaded successfully:', response);
          
          // Add to uploaded files list
          const uploadedFile: UploadedFile = {
            id: response.fileId || Date.now().toString() + Math.random().toString(36).substr(2, 9),
            name: file.name,
            size: file.size,
            type: file.type,
            uploadDate: new Date(),
            url: response.fileUrl || URL.createObjectURL(file)
          };
          
          this.uploadedFiles.push(uploadedFile);
          this.toasterService.showSuccess('Upload complete', `${file.name} uploaded successfully`);
        },
        error: (error: any) => {
          console.error('Error uploading file:', error);
          this.toasterService.showError('Upload failed', `Failed to upload ${file.name}`);
        }
      });
    }
  }

  getFileIcon(fileType: string): string {
    if (fileType.includes('pdf')) return 'file-pdf';
    if (fileType.includes('word') || fileType.includes('document')) return 'file-word';
    if (fileType.includes('excel') || fileType.includes('sheet')) return 'file-excel';
    if (fileType.includes('image')) return 'file-image';
    return 'file';
  }

  formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  downloadFile(file: UploadedFile) {
    if (file.url) {
      const link = document.createElement('a');
      link.href = file.url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  }

  deleteFile(file: UploadedFile) {
    // Show confirmation dialog with higher z-index to appear above modal
    Swal.fire({
      title: 'Delete File?',
      text: `Are you sure you want to delete "${file.name}"?`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc3545',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Yes, delete it',
      cancelButtonText: 'Cancel',
      customClass: {
        container: 'swal-high-z-index'
      },
      backdrop: true
    }).then((result) => {
      if (result.isConfirmed) {
        // Get current user
        const currentUser = this.sessionService.getCurrentUser();
        const userId = currentUser?.empId || currentUser?.employeeId || '';
        
        // Convert file.id to number
        const fileId = parseInt(file.id, 10);
        
        if (!fileId || isNaN(fileId)) {
          this.toasterService.showError('Error', 'Invalid file ID');
          return;
        }
        
        // Call API to delete file
        this.api.deleteTaskFile(fileId, userId).subscribe({
          next: (response: any) => {
            if (response && response.success) {
              // Remove file from local array
              const index = this.uploadedFiles.findIndex(f => f.id === file.id);
              if (index > -1) {
                if (this.uploadedFiles[index].url) {
                  URL.revokeObjectURL(this.uploadedFiles[index].url);
                }
                this.uploadedFiles.splice(index, 1);
              }
              
              this.toasterService.showSuccess('File Deleted', 'File deleted successfully');
              console.log('File deleted:', file.name);
            } else {
              this.toasterService.showError('Delete Failed', response?.message || 'Failed to delete file');
            }
          },
          error: (error: any) => {
            console.error('Error deleting file:', error);
            this.toasterService.showError('Error', 'Failed to delete file. Please try again.');
          }
        });
      }
    });
  }

  removeFile(index: number) {
    const file = this.uploadedFiles[index];
    if (file.url) {
      URL.revokeObjectURL(file.url);
    }
    this.uploadedFiles.splice(index, 1);
  }

  // Getter for favorite tasks for the HTML template
  get favouriteTaskList(): Task[] {
    return this.tasks.filter(t => t.isFavorite);
  }

  // Progress Circle 3D Methods - Circular Drag Functionality
  startProgressDrag(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.isDraggingProgress = true;
    this.isProgressAnimating = false;

    // Store the progress circle element
    this.progressCircle3DElement = (event.currentTarget as HTMLElement);

    // Add global mouse event listeners
    const boundOnDrag = this.onProgressDrag.bind(this);
    const boundEndDrag = this.endProgressDrag.bind(this);

    document.addEventListener('mousemove', boundOnDrag);
    document.addEventListener('mouseup', boundEndDrag);

    // Store bound functions for cleanup
    (this.progressCircle3DElement as any)._boundOnDrag = boundOnDrag;
    (this.progressCircle3DElement as any)._boundEndDrag = boundEndDrag;

    // Update progress immediately on click
    this.updateProgressFromEvent(event);
  }

  onProgressDrag(event: MouseEvent) {
    if (!this.isDraggingProgress || !this.progressCircle3DElement) return;

    this.updateProgressFromEvent(event);
  }

  private updateProgressFromEvent(event: MouseEvent) {
    if (!this.progressCircle3DElement) return;

    const rect = this.progressCircle3DElement.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    // Calculate angle from center
    const deltaX = event.clientX - centerX;
    const deltaY = event.clientY - centerY;
    let angle = Math.atan2(deltaY, deltaX) * (180 / Math.PI);

    // Normalize angle to 0-360 degrees, starting from top (-90 degrees offset)
    angle = (angle + 90 + 360) % 360;

    // Convert angle to percentage
    const newProgress = Math.round((angle / 360) * 100);

    // Clamp between 0 and 100
    const oldProgress = this.taskProgress;
    this.taskProgress = Math.max(0, Math.min(100, newProgress));

    // Always animate when dragging to show smooth value changes
    if (this.isDraggingProgress) {
      this.isProgressAnimating = true;
    } else if (Math.abs(oldProgress - this.taskProgress) > 1) {
      this.isProgressAnimating = true;
      setTimeout(() => {
        this.isProgressAnimating = false;
      }, 300);
    }
  }

  endProgressDrag() {
    if (this.isDraggingProgress && this.progressCircle3DElement) {
      this.isDraggingProgress = false;

      // Remove global event listeners using stored bound functions
      const boundOnDrag = (this.progressCircle3DElement as any)._boundOnDrag;
      const boundEndDrag = (this.progressCircle3DElement as any)._boundEndDrag;

      if (boundOnDrag) {
        document.removeEventListener('mousemove', boundOnDrag);
      }
      if (boundEndDrag) {
        document.removeEventListener('mouseup', boundEndDrag);
      }

      // Clean up stored functions
      delete (this.progressCircle3DElement as any)._boundOnDrag;
      delete (this.progressCircle3DElement as any)._boundEndDrag;

      // Add completion animation for both progress circle and premium 3D bar
      this.isProgressAnimating = true;
      this.isProgressChanging = true;
      setTimeout(() => {
        this.isProgressAnimating = false;
        this.isProgressChanging = false;
      }, 600);

      // Update selected task progress if available
      if (this.selectedTask) {
        const oldProgress = this.selectedTask.progress;
        this.selectedTask.progress = this.taskProgress;

        // Log progress update activity
        this.logTaskAction('progress_update', {
          oldProgress,
          progress: this.taskProgress,
          taskTitle: this.selectedTask.title
        });
      }

      // Here you could emit an event or call an API to save the progress
      console.log('Progress updated to:', this.taskProgress + '%');

      this.progressCircle3DElement = null;
    }
  }

  // Manual Progress Input Methods
  onManualProgressChange(event: any) {
    const value = parseInt(event.target.value);
    if (!isNaN(value)) {
      const oldProgress = this.taskProgress;
      this.taskProgress = Math.max(0, Math.min(100, value));

      // Update the input field to reflect the clamped value
      event.target.value = this.taskProgress;

      // Log progress change
      if (Math.abs(this.taskProgress - oldProgress) >= 1) {
        this.logTaskAction('progress_update', {
          oldProgress,
          progress: this.taskProgress,
          taskTitle: this.selectedTask?.title || 'Current Task'
        });
      }

      // Update selected task progress if available
      if (this.selectedTask) {
        this.selectedTask.progress = this.taskProgress;
      }

      // Add animation effects for both progress circle and premium 3D bar
      this.isProgressAnimating = true;
      this.isProgressChanging = true;
      setTimeout(() => {
        this.isProgressAnimating = false;
        this.isProgressChanging = false;
      }, 800);
    }
  }

  setQuickProgress(value: number) {
    const oldProgress = this.taskProgress;
    this.taskProgress = value;

    // Log progress change
    this.logTaskAction('progress_update', {
      oldProgress,
      progress: this.taskProgress,
      taskTitle: this.selectedTask?.title || 'Current Task'
    });

    // Update selected task progress if available
    if (this.selectedTask) {
      this.selectedTask.progress = this.taskProgress;
    }

    // Add animation effects for both progress circle and premium 3D bar
    this.isProgressAnimating = true;
    this.isProgressChanging = true;
    setTimeout(() => {
      this.isProgressAnimating = false;
      this.isProgressChanging = false;
    }, 1000);
  }

  ngOnDestroy() {
    this.closeColFilter();
    // Clean up break timer interval
    if (this.breakTimerInterval) {
      clearInterval(this.breakTimerInterval);
      this.breakTimerInterval = null;
    }
  }

  // Close dropdowns when clicking outside
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event) {
    const target = event.target as HTMLElement;

    // Column filter box: any click outside it (or its funnel button) closes it
    if (this.openFilterCol && !target.closest('.col-filter-pop, .hc-filter')) {
      this.closeColFilter();
    }

    // Check if click is outside assignee dropdown
    if (this.isAssigneeDropdownVisible) {
      const assigneeWrapper = target.closest('.multi-select-wrapper');
      if (!assigneeWrapper) {
        this.isAssigneeDropdownVisible = false;
      }
    }
    
    // Check if click is outside project dropdown
    if (this.isProjectDropdownVisible) {
      const projectWrapper = target.closest('.searchable-dropdown-wrapper');
      if (!projectWrapper) {
        this.isProjectDropdownVisible = false;
      }
    }
  }

  // Start active task from header
  startActiveTask() {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'Action Blocked',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s).<br>Please close them before starting any task.`,
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'OK'
      });
      return;
    }
    
    if (!this.activeTask) {
      this.toasterService.showError('Error', 'No active task to start');
      return;
    }

    // Start the live timer
    this.startActiveTaskTimer();

    // Call the existing startTask method
    this.startTask(this.activeTask.id);
  }

  // Check if there are AUTO CLOSED tasks in MY TASKS list
  hasAutoClosedTasks(): boolean {
    return this.myTasksList.some(task => 
      task.status?.toUpperCase() === 'AUTO CLOSED' || 
      task.status?.toUpperCase() === 'AUTO-CLOSED' ||
      task.status?.toUpperCase() === 'AUTOCLOSED'
    );
  }

  // Get count of AUTO CLOSED tasks
  getAutoClosedTasksCount(): number {
    return this.myTasksList.filter(task => 
      task.status?.toUpperCase() === 'AUTO CLOSED' || 
      task.status?.toUpperCase() === 'AUTO-CLOSED' ||
      task.status?.toUpperCase() === 'AUTOCLOSED'
    ).length;
  }

  // Check AUTO CLOSED tasks count from API
  checkAutoClosedTasksCount() {
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      console.warn('No user ID found for AUTO CLOSED check');
      return;
    }
    
    this.api.GetAutoClosedTaskCount(userId).subscribe({
      next: (response: any) => {
        console.log('AUTO CLOSED task count response:', response);
        
        if (response && response.success) {
          this.autoClosedTaskCount = response.data || 0;
          this.isBlockedByAutoClosedTasks = this.autoClosedTaskCount > 0;
          
          console.log('AUTO CLOSED count:', this.autoClosedTaskCount, 'Blocked:', this.isBlockedByAutoClosedTasks);
          
          if (this.isBlockedByAutoClosedTasks) {
            console.warn(`User is blocked from starting tasks due to ${this.autoClosedTaskCount} AUTO CLOSED task(s)`);
          }
        }
      },
      error: (error: any) => {
        console.error('Error checking AUTO CLOSED task count:', error);
        // On error, don't block the user
        this.autoClosedTaskCount = 0;
        this.isBlockedByAutoClosedTasks = false;
      }
    });
  }

  // Scroll to AUTO CLOSED tasks in the listing
  scrollToAutoClosedTasks() {
    // Switch to MY TASKS tab
    this.activeTab = 'MY TASKS';
    
    // Scroll to task listing section
    setTimeout(() => {
      const taskListingElement = document.querySelector('.task-listing-section');
      if (taskListingElement) {
        taskListingElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 100);
    
    this.toasterService.showInfo('Auto-Closed Tasks', 'Showing auto-closed tasks in the listing below');
  }

  // Close all AUTO CLOSED tasks
  closeAllAutoClosedTasks() {
    const autoClosedTasks = this.myTasksList.filter(task => 
      task.status?.toUpperCase() === 'AUTO CLOSED' || 
      task.status?.toUpperCase() === 'AUTO-CLOSED' ||
      task.status?.toUpperCase() === 'AUTOCLOSED'
    );

    if (autoClosedTasks.length === 0) {
      this.toasterService.showInfo('No Tasks', 'No auto-closed tasks to close');
      return;
    }

    // Show confirmation
    Swal.fire({
      title: 'Close All Auto-Closed Tasks?',
      html: `
        <p>You are about to close <strong>${autoClosedTasks.length}</strong> auto-closed task${autoClosedTasks.length > 1 ? 's' : ''}.</p>
        <p style="color: #666; margin-top: 10px;">This will change their status to "CLOSED".</p>
      `,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Yes, Close All',
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#6366f1',
      cancelButtonColor: '#6b7280'
    }).then((result) => {
      if (result.isConfirmed) {
        this.executeCloseAllAutoClosedTasks(autoClosedTasks);
      }
    });
  }

  // Execute closing all AUTO CLOSED tasks
  executeCloseAllAutoClosedTasks(tasks: ActiveTaskDto[]) {
    let completedCount = 0;
    let failedCount = 0;

    // Show loading
    Swal.fire({
      title: 'Closing Tasks...',
      html: `Processing ${tasks.length} task${tasks.length > 1 ? 's' : ''}...`,
      allowOutsideClick: false,
      didOpen: () => {
        Swal.showLoading();
      }
    });

    // Process each task
    const promises = tasks.map(task => {
      const timerRequest = {
        taskId: task.taskId,
        userId: this.sessionService.getCurrentUser()?.empId || '',
        action: 'CLOSED'
      };

      return this.api.executeTimer(timerRequest).toPromise()
        .then((response: any) => {
          if (response && response.success) {
            completedCount++;
          } else {
            failedCount++;
          }
        })
        .catch(() => {
          failedCount++;
        });
    });

    // Wait for all promises to complete
    Promise.all(promises).then(() => {
      // Reload active tasks
      this.loadActiveTasks();

      // Show result
      if (failedCount === 0) {
        Swal.fire({
          icon: 'success',
          title: 'All Tasks Closed!',
          text: `Successfully closed ${completedCount} task${completedCount > 1 ? 's' : ''}`,
          confirmButtonColor: '#6366f1',
          timer: 2000
        });
      } else {
        Swal.fire({
          icon: 'warning',
          title: 'Partially Completed',
          html: `
            <p>Closed: ${completedCount} task${completedCount > 1 ? 's' : ''}</p>
            <p>Failed: ${failedCount} task${failedCount > 1 ? 's' : ''}</p>
          `,
          confirmButtonColor: '#6366f1'
        });
      }
    });
  }

  // Pause active task from header
  pauseActiveTask() {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'AUTO CLOSED Tasks Pending',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s) that need to be closed.<br><br>Please close them before pausing any tasks.`,
        confirmButtonText: 'OK',
        confirmButtonColor: '#dc2626'
      });
      return;
    }
    
    if (!this.activeTask) {
      this.toasterService.showError('Error', 'No active task to pause');
      return;
    }

    // Pause the live timer
    this.pauseActiveTaskTimer();

    // Call the existing pauseTask method
    this.pauseTask(this.activeTask.id);
  }

  // Resume the live timer for active task
  private resumeActiveTaskTimer() {
    // Safety check: Stop break timer if it's running
    if (this.breakTimerInterval) {
      clearInterval(this.breakTimerInterval);
      this.breakTimerInterval = null;
      console.log('Break timer stopped because task timer is resuming');
    }

    // Clear any existing task timer
    if (this.activeTaskTimerInterval) {
      clearInterval(this.activeTaskTimerInterval);
      this.activeTaskTimerInterval = null;
    }

    // Set start time
    this.activeTaskStartTime = new Date();

    // Start the interval timer
    this.activeTaskTimerInterval = setInterval(() => {
      this.activeTaskElapsedSeconds++;
      this.updateActiveTaskTimerDisplay();
    }, 1000);

    console.log('Active task timer resumed');
  }

  // Resume active task from header
  resumeActiveTask() {
    // Check if blocked by AUTO CLOSED tasks
    if (this.isBlockedByAutoClosedTasks) {
      Swal.fire({
        icon: 'warning',
        title: 'Action Blocked',
        html: `You have <strong>${this.autoClosedTaskCount}</strong> AUTO CLOSED task(s).<br>Please close them before resuming any task.`,
        confirmButtonColor: '#ef4444',
        confirmButtonText: 'OK'
      });
      return;
    }
    
    if (!this.activeTask) {
      this.toasterService.showError('Error', 'No active task to resume');
      return;
    }

    // Resume the live timer
    this.resumeActiveTaskTimer();

    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Prepare timer action request
    const timerRequest: any = {
      taskId: this.activeTask.id,
      userId: userId,
      action: 'START'
    };
    
    console.log('Resuming active task with request:', timerRequest);
    
    // Call API to start/resume timer
    this.api.executeTimer(timerRequest).subscribe({
      next: (response: any) => {
        console.log('Resume active task API response:', response);
        
        if (response && response.success) {
          console.log('Active task resumed successfully');
          
          // Reset break tracker when resuming a task
          this.resetBreakTracker();
          
          // Show success toaster
          this.toasterService.showSuccess('Task Resumed', 'Task timer has been resumed successfully!');
          
          // Reload active tasks to get latest updates
          this.loadActiveTasks();
        } else {
          console.error('Failed to resume active task:', response?.message);
          this.toasterService.showError('Resume Failed', response?.message || 'Failed to resume task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error resuming active task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while resuming the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  // Stop active task from header
  stopActiveTask() {
    if (!this.activeTask) {
      this.toasterService.showError('Error', 'No active task to stop');
      return;
    }

    // Don't stop the timer or change header status
    // Just open the modal for the user to stop the task
    
    // Open the task details modal
    this.openTaskDetailsModal(this.activeTask);
  }

  // Pause task from modal
  pauseTaskFromModal() {
    if (!this.selectedTask) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }

    console.log('Pausing task from modal:', this.selectedTask.id);
    
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Prepare timer action request
    const timerRequest: any = {
      taskId: this.selectedTask.id,
      userId: userId,
      action: 'PAUSED'
    };
    
    console.log('Pausing task with request:', timerRequest);
    
    // Call API to pause timer
    this.api.executeTimer(timerRequest).subscribe({
      next: (response: any) => {
        console.log('Pause task API response:', response);
        
        if (response && response.success) {
          console.log('Task paused successfully');
          
          // Update local status immediately for UI feedback
          this.selectedTaskDetailStatus = 'pause';
          console.log('Status updated to pause, current value:', this.selectedTaskDetailStatus);
          
          // Force Angular change detection
          this.cdr.detectChanges();
          
          // Show success toaster
          this.toasterService.showSuccess('Task Paused', 'Task timer has been paused successfully!');
          
          // Reload active tasks to get latest updates
          this.loadActiveTasks();
          
          // Reload task details to update the modal
          if (this.selectedTask) {
            const categoryId = this.selectedTask.categoryId || this.getCategoryIdFromTask(this.selectedTask);
            this.api.getTaskById(this.selectedTask.id, userId, categoryId || 0).subscribe({
              next: (taskResponse: any) => {
                if (taskResponse && taskResponse.success && taskResponse.data) {
                  const taskDetails = taskResponse.data;
                  const apiStatus = taskDetails.status?.toUpperCase() || '';
                  if (apiStatus === 'PAUSED') {
                    this.selectedTaskDetailStatus = 'pause';
                  }
                  console.log('Task details reloaded, status:', this.selectedTaskDetailStatus);
                  // Force change detection again after API reload
                  this.cdr.detectChanges();
                }
              },
              error: (error: any) => {
                console.error('Error reloading task details:', error);
              }
            });
          }
        } else {
          console.error('Failed to pause task:', response?.message);
          this.toasterService.showError('Pause Failed', response?.message || 'Failed to pause task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error pausing task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while pausing the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  // Resume task from modal
  resumeTaskFromModal() {
    if (!this.selectedTask) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }

    console.log('Resuming task from modal:', this.selectedTask.id);
    
    // Get current user
    const currentUser = this.sessionService.getCurrentUser();
    const userId = currentUser?.empId || currentUser?.employeeId || '';
    
    if (!userId) {
      this.toasterService.showError('Error', 'Unable to identify current user. Please log in again.');
      return;
    }
    
    // Prepare timer action request
    const timerRequest: any = {
      taskId: this.selectedTask.id,
      userId: userId,
      action: 'START'
    };
    
    console.log('Resuming task with request:', timerRequest);
    
    // Call API to start/resume timer
    this.api.executeTimer(timerRequest).subscribe({
      next: (response: any) => {
        console.log('Resume task API response:', response);
        
        if (response && response.success) {
          console.log('Task resumed successfully');
          
          // Reset break tracker when resuming a task
          this.resetBreakTracker();
          
          // Update local status immediately for UI feedback
          this.selectedTaskDetailStatus = 'running';
          
          // Force Angular change detection
          this.cdr.detectChanges();
          
          // Show success toaster
          this.toasterService.showSuccess('Task Resumed', 'Task timer has been resumed successfully!');
          
          // Reload active tasks to get latest updates
          this.loadActiveTasks();
          
          // Reload task details to update the modal
          if (this.selectedTask) {
            const categoryId = this.selectedTask.categoryId || this.getCategoryIdFromTask(this.selectedTask);
            this.api.getTaskById(this.selectedTask.id, userId, categoryId || 0).subscribe({
              next: (taskResponse: any) => {
                if (taskResponse && taskResponse.success && taskResponse.data) {
                  const taskDetails = taskResponse.data;
                  const apiStatus = taskDetails.status?.toUpperCase() || '';
                  if (apiStatus === 'RUNNING') {
                    this.selectedTaskDetailStatus = 'running';
                  }
                  console.log('Task details reloaded, status:', this.selectedTaskDetailStatus);
                  // Force change detection again after API reload
                  this.cdr.detectChanges();
                }
              },
              error: (error: any) => {
                console.error('Error reloading task details:', error);
              }
            });
          }
        } else {
          console.error('Failed to resume task:', response?.message);
          this.toasterService.showError('Resume Failed', response?.message || 'Failed to resume task. Please try again.');
        }
      },
      error: (error: any) => {
        console.error('Error resuming task:', error);
        const errorMessage = error?.error?.message || error?.message || 'An error occurred while resuming the task.';
        this.toasterService.showError('Error', errorMessage);
      }
    });
  }

  // Stop task from modal
  stopTaskFromModal() {
    if (!this.selectedTask) {
      this.toasterService.showError('Error', 'No task selected');
      return;
    }

    console.log('Stopping task from modal:', this.selectedTask.id);
    
    // Call the existing stopTask method
    this.stopTask(this.selectedTask.id);
    
    // Close the modal after stopping
    setTimeout(() => {
      this.closeTaskDetailsModal();
    }, 1000);
  }
}
