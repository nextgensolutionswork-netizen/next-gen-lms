export interface OnboardingKpis {
  total: number;
  completed: number;
  pending: number;
  inProgress: number;
  blocked: number;
  unassigned?: number;
  thisMonthPending: number;
  overdue: number;
  uniqueServerCustomers?: number;
  totalServerSubscriptions?: number;
  serverOnlyCustomers?: number;
  totalServerRenewals: number;
  serverRenewalsThisMonth: number;
  activeServers: number;
  pendingServerActivations: number;
  upcomingServerRenewals: number;
  expiringToday?: number;
  expiringIn3Days?: number;
  expiringIn7Days?: number;
  expiredServerAccess: number;
}

export interface ActivityBreakdownRow {
  key: string;
  title: string;
  completed: number;
  pending: number;
  applicable: number;
}

export interface OnboardingWorkspaceData {
  kpis: OnboardingKpis;
  completionPercentage: number;
  activityPendingCounts: ActivityBreakdownRow[];
  cases: any[];
  registerPagination?: {
    items: any[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
  admissionsRegister?: any[];
  admissionsPagination?: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
  sapSystems: any[];
  sapAllocations: any[];
  serverCustomers?: any[];
  serverRenewalHistory?: any[];
  renewals: any[];
  reconciliation?: any[];
  reconciliationSummary?: any;
  historicalReconciliation?: any[];
  employeePerformance?: any[];
  institutePerformance?: any[];
  coursePerformance?: any[];
  oldestPendingCases?: any[];
  recentActivities?: any[];
  notifications?: any[];
  filtersMeta?: {
    institutes: Array<{ id: string; name: string }>;
    courses: Array<{ id: string; name: string }>;
    batches: Array<{ id: string; name: string; course_id?: string; institute_id?: string | null }>;
    consultants: Array<{ id: string; name: string; role?: string }>;
    counsellors: Array<{ id: string; name: string }>;
    onboardingStaff: Array<{ id: string; name: string }>;
  };
}

export type WorkspaceView =
  | 'overview'
  | 'register'
  | 'admissions'
  | 'activities'
  | 'servers'
  | 'renewals'
  | 'tasks'
  | 'reports'
  | 'reconciliation';

export interface WorkspaceFilters {
  search: string;
  instituteId: string;
  courseId: string;
  trainingType: string;
  admissionMonth: string;
  employeeId: string;
  status: string;
}
