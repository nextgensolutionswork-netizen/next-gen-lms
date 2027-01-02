import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { store } from '@/lib/services/data-store';
import { idempotencyService, IdempotencyConflictError } from '@/lib/services/idempotency-service';
import type { Admission, Student, UserProfile } from '@/types';

// Keep mocked Supabase state mutable per test
let mockSupabaseState: {
  enabled: boolean;
  snapshot: any;
  revision: number;
  admissions: any[];
  students: any[];
  payments: any[];
  receipts: any[];
  onboardingCases: any[];
  profiles: any[];
  studentsError: any;
  commitError: any;
  commitCalls: Array<{ fn: string; args: any }>;
};

function makeTableQuery(table: string) {
  let tenantFilter: string | null = null;
  const builder: any = {
    select: () => builder,
    eq: (col: string, val: any) => {
      if (col === 'tenant_id') tenantFilter = val;
      return builder;
    },
    or: () => builder,
    order: () => builder,
    range: async () => {
      if (table === 'admissions') {
        const rows = mockSupabaseState.admissions.filter(
          (r) => !tenantFilter || r.tenant_id === tenantFilter
        );
        return { data: rows, error: null };
      }
      if (table === 'students') {
        if (mockSupabaseState.studentsError) {
          return { data: null, error: mockSupabaseState.studentsError };
        }
        const rows = mockSupabaseState.students.filter(
          (r) => !tenantFilter || r.tenant_id === tenantFilter
        );
        return { data: rows, error: null };
      }
      if (table === 'payments') {
        return { data: mockSupabaseState.payments, error: null };
      }
      if (table === 'receipts') {
        return { data: mockSupabaseState.receipts, error: null };
      }
      if (table === 'onboarding_cases') {
        return { data: mockSupabaseState.onboardingCases, error: null };
      }
      return { data: [], error: null };
    },
    maybeSingle: async () => {
      if (table === 'fee_workflow_state') {
        return {
          data: {
            revision: mockSupabaseState.revision,
            snapshot: structuredClone(mockSupabaseState.snapshot),
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    then: (resolve: any, reject: any) => {
      if (table === 'profiles') {
        return Promise.resolve({ data: mockSupabaseState.profiles, error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    },
  };
  return builder;
}

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return {
    ...actual,
    isLiveSupabaseEnabled: () => mockSupabaseState.enabled,
    isProductionEnvironment: () => false,
  };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => makeTableQuery(table),
    rpc: async (fn: string, args: any) => {
      mockSupabaseState.commitCalls.push({ fn, args });
      if (mockSupabaseState.commitError) {
        return { data: null, error: mockSupabaseState.commitError };
      }
      if (fn === 'commit_fee_workflow') {
        // Enforce students_admission_id_key just like PostgreSQL
        const seenByAdmission = new Map<string, string>();
        for (const s of args?.p_snapshot?.students || []) {
          if (!s?.admission_id) continue;
          const prev = seenByAdmission.get(s.admission_id);
          if (prev && prev !== s.id) {
            return {
              data: null,
              error: {
                code: '23505',
                constraint: 'students_admission_id_key',
                message: 'duplicate key value violates unique constraint "students_admission_id_key"',
              },
            };
          }
          seenByAdmission.set(s.admission_id, s.id);
        }
        mockSupabaseState.revision += 1;
        mockSupabaseState.snapshot = structuredClone(args.p_snapshot);
        return { data: mockSupabaseState.revision, error: null };
      }
      return { data: null, error: null };
    },
  }),
}));

import { paymentTransaction, clearPaymentTransactionHydrationCache } from '@/lib/services/payment-workflow-transaction';
import { paymentWorkflowClient } from '@/lib/services/payment-workflow-client';

const ACTOR: UserProfile = {
  id: '8938531d-67bb-4e15-acaa-b8a1cc3618a2',
  email: 'admin@test.invalid',
  full_name: 'Test Admin',
  role: 'super_admin',
  is_active: true,
  tenant_id: 'default',
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
} as UserProfile;

const EXISTING_ADM_ID = '7caf263b-7b49-4d5c-9e88-22491e118b82';
const EXISTING_STU_ID = '8adfe0e3-279e-499d-b52a-078ec98bb43f';
const P5_ADM_ID = 'd78402c4-2729-4591-b2d9-81baae9e332c';
const P5_STU_ID = '393b0016-c75e-496a-9ecc-79faa1536fef';

function makeBaseAdmission(overrides: Partial<Admission> = {}): Admission {
  return {
    id: EXISTING_ADM_ID,
    tenant_id: 'default',
    admission_number: 'ADM-2026-0001',
    student_unique_id: 'NGERP-2026-00001',
    student_name: 'Existing Student',
    phone: '+91 98323 42123',
    email: 'test@gmail.com',
    dob: '1998-06-11',
    gender: 'Male',
    address: 'Hyderabad',
    city: 'Hyderabad',
    education: 'Graduate',
    experience_years: 1,
    current_employment_status: 'Employed',
    course_id: '3a799509-6e63-461e-a30a-2c6be3bd8077',
    training_mode: 'Online',
    admission_date: '2026-12-25',
    course_fee: 35000,
    discount: 5000,
    net_payable: 30000,
    payment_plan: 'Full Payment',
    status: 'Confirmed',
    created_at: '2026-12-25T09:49:16.000Z',
    updated_at: '2026-12-25T09:49:16.000Z',
    ...overrides,
  } as Admission;
}

function makeBaseStudent(overrides: Partial<Student> = {}): Student {
  return {
    id: EXISTING_STU_ID,
    tenant_id: 'default',
    admission_id: EXISTING_ADM_ID,
    admission_number: 'ADM-2026-0001',
    student_code: 'STU-FICO-001',
    student_unique_id: 'NGERP-2026-00001',
    full_name: 'Existing Student',
    email: 'test@gmail.com',
    phone: '+91 98323 42123',
    course_id: '3a799509-6e63-461e-a30a-2c6be3bd8077',
    joining_date: '2026-12-25',
    status: 'Active',
    total_fee: 30000,
    paid_amount: 20000,
    outstanding_amount: 10000,
    attendance_percentage: 0,
    course_progress: 0,
    placement_status: 'Not Started',
    created_at: '2026-12-25T09:49:16.000Z',
    updated_at: '2026-12-26T05:31:45.000Z',
    ...overrides,
  } as Student;
}

describe('Student Admission Duplicate ID Remediation (students_admission_id_key)', () => {
  let savedAdmissions: Admission[];
  let savedStudents: Student[];
  let savedFeeAccounts: any[];
  let savedPayments: any[];
  let savedStudentPayments: any[];
  let savedReceipts: any[];
  let savedOnboarding: any[];
  let savedUsers: UserProfile[];

  beforeEach(() => {
    savedAdmissions = structuredClone(store.admissions || []);
    savedStudents = structuredClone(store.students || []);
    savedFeeAccounts = structuredClone(store.feeAccounts || []);
    savedPayments = structuredClone(store.payments || []);
    savedStudentPayments = structuredClone(store.studentPayments || []);
    savedReceipts = structuredClone(store.receipts || []);
    savedOnboarding = structuredClone(store.onboardingCases || []);
    savedUsers = structuredClone(store.users || []);

    store.admissions = [];
    store.students = [];
    store.feeAccounts = [];
    store.payments = [];
    store.studentPayments = [];
    store.receipts = [];
    store.onboardingCases = [];
    store.users = [ACTOR];
    clearPaymentTransactionHydrationCache();

    mockSupabaseState = {
      enabled: true,
      revision: 3,
      snapshot: {
        admissions: [makeBaseAdmission({ student_id: EXISTING_STU_ID })],
        students: [makeBaseStudent()],
        feeAccounts: [],
        installments: [],
        payments: [],
        studentPayments: [],
        studentFees: [],
        receipts: [],
        onboardingCases: [],
        auditLogs: [],
        feeApprovalHistories: [],
        studentFinancialLedgers: [],
      },
      admissions: [
        makeBaseAdmission(),
        makeBaseAdmission({
          id: P5_ADM_ID,
          admission_number: 'TMP-P5-d78402c4',
          student_unique_id: undefined,
          student_name: 'Disposable P5 Student',
          email: 'p5tmp@example.invalid',
          phone: '+919000000055',
          course_fee: 28000,
          discount: 0,
          net_payable: 28000,
        }),
      ],
      students: [
        makeBaseStudent(),
        makeBaseStudent({
          id: P5_STU_ID,
          admission_id: P5_ADM_ID,
          admission_number: 'TMP-P5-d78402c4',
          student_code: 'P5-393b00',
          student_unique_id: undefined,
          full_name: 'Disposable P5 Student',
          email: 'p5tmp@example.invalid',
          phone: '+919000000055',
          total_fee: 28000,
          paid_amount: 28000,
          outstanding_amount: 0,
        }),
      ],
      payments: [],
      receipts: [],
      onboardingCases: [],
      profiles: [ACTOR],
      studentsError: null,
      commitError: null,
      commitCalls: [],
    };
  });

  afterEach(() => {
    store.admissions = savedAdmissions;
    store.students = savedStudents;
    store.feeAccounts = savedFeeAccounts;
    store.payments = savedPayments;
    store.studentPayments = savedStudentPayments;
    store.receipts = savedReceipts;
    store.onboardingCases = savedOnboarding;
    store.users = savedUsers;
    clearPaymentTransactionHydrationCache();
    vi.restoreAllMocks();
  });

  it('1-5. reproduces exact Phase 5 snapshot desync and preserves P5 student UUID without phantom synthesis', async () => {
    await paymentTransaction(ACTOR, async () => {
      const p5Adm = store.admissions.find((a) => a.id === P5_ADM_ID);
      const p5Students = store.students.filter((s) => s.admission_id === P5_ADM_ID);
      expect(p5Adm).toBeDefined();
      expect(p5Adm?.student_id).toBe(P5_STU_ID);
      expect(p5Students).toHaveLength(1);
      expect(p5Students[0].id).toBe(P5_STU_ID);
      expect(p5Students[0].student_code).toBe('P5-393b00');
      return true;
    });

    expect(mockSupabaseState.commitCalls).toHaveLength(1);
    const committedStudents = mockSupabaseState.commitCalls[0].args.p_snapshot.students;
    const committedP5Students = committedStudents.filter((s: any) => s.admission_id === P5_ADM_ID);
    expect(committedP5Students).toHaveLength(1);
    expect(committedP5Students[0].id).toBe(P5_STU_ID);
  });

  it('6. repeated hydration does not create duplicate student or admission rows', async () => {
    await paymentTransaction(ACTOR, () => true);
    await paymentTransaction(ACTOR, () => true);
    expect(store.admissions.filter((a) => a.id === P5_ADM_ID)).toHaveLength(1);
    expect(store.students.filter((s) => s.id === P5_STU_ID)).toHaveLength(1);
    expect(store.students.filter((s) => s.admission_id === P5_ADM_ID)).toHaveLength(1);
  });

  it('7. repeated reconciliation is idempotent and never creates phantom students', () => {
    store.admissions = [makeBaseAdmission({ id: P5_ADM_ID, student_id: P5_STU_ID })];
    store.students = [makeBaseStudent({ id: P5_STU_ID, admission_id: P5_ADM_ID })];

    store.reconcileAdmissionsAndStudents();
    store.reconcileAdmissionsAndStudents();
    store.reconcileAdmissionsAndStudents();

    expect(store.students).toHaveLength(1);
    expect(store.students[0].id).toBe(P5_STU_ID);
    expect(store.admissions[0].student_id).toBe(P5_STU_ID);
  });

  it('8. detects conflicting admission/student relationships and fails closed', () => {
    store.admissions = [
      makeBaseAdmission({ id: P5_ADM_ID, student_id: '00000000-0000-4000-8000-000000000099' }),
    ];
    store.students = [
      makeBaseStudent({ id: P5_STU_ID, admission_id: P5_ADM_ID }),
      makeBaseStudent({
        id: '00000000-0000-4000-8000-000000000099',
        admission_id: undefined,
        admission_number: 'OTHER',
        student_code: 'OTHER-01',
      }),
    ];

    expect(() => store.reconcileAdmissionsAndStudents()).toThrow(/Conflict:/i);
  });

  it('8b. detects multiple student rows referencing the same admission_id and fails closed', () => {
    store.admissions = [makeBaseAdmission({ id: P5_ADM_ID })];
    store.students = [
      makeBaseStudent({ id: P5_STU_ID, admission_id: P5_ADM_ID }),
      makeBaseStudent({
        id: '00000000-0000-4000-8000-000000000077',
        admission_id: P5_ADM_ID,
        student_code: 'DUP-01',
      }),
    ];

    expect(() => store.reconcileAdmissionsAndStudents()).toThrow(/Multiple student records/i);
  });

  it('9. authoritative normalized student fields override stale snapshot fields', async () => {
    mockSupabaseState.snapshot.students = [
      makeBaseStudent({
        full_name: 'Stale Name',
        student_code: 'STALE-CODE',
        paid_amount: 0,
        outstanding_amount: 30000,
        onboarding_required: true,
      }),
    ];

    await paymentTransaction(ACTOR, async () => {
      const stu = store.students.find((s) => s.id === EXISTING_STU_ID)!;
      expect(stu.full_name).toBe('Existing Student');
      expect(stu.student_code).toBe('STU-FICO-001');
      expect(stu.paid_amount).toBe(20000);
      expect(stu.outstanding_amount).toBe(10000);
      // Snapshot-only app field preserved
      expect(stu.onboarding_required).toBe(true);
    }, true);
  });

  it('10. student hydration query failure aborts transaction safely (fail closed)', async () => {
    mockSupabaseState.studentsError = { message: 'connection reset' };
    await expect(paymentTransaction(ACTOR, async () => true)).rejects.toThrow(
      /Failed to load students/i
    );
    expect(mockSupabaseState.commitCalls).toHaveLength(0);
    expect(mockSupabaseState.revision).toBe(3);
  });

  it('11. cross-tenant hydration isolates other tenant students', async () => {
    mockSupabaseState.students.push(
      makeBaseStudent({
        id: '00000000-0000-4000-8000-000000000123',
        tenant_id: 'other-tenant',
        admission_id: '00000000-0000-4000-8000-000000000124',
        student_code: 'OTHER-TENANT-001',
      })
    );

    await paymentTransaction(ACTOR, async () => {
      expect(
        store.students.find((s) => s.id === '00000000-0000-4000-8000-000000000123')
      ).toBeUndefined();
    }, true);
  });

  it('12. maps students_admission_id_key (23505) to HTTP 409 Conflict without exposing internals', async () => {
    mockSupabaseState.commitError = {
      code: '23505',
      constraint: 'students_admission_id_key',
      message: 'duplicate key value violates unique constraint "students_admission_id_key"',
    };

    await expect(paymentTransaction(ACTOR, async () => true)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringMatching(/student record already exists for this admission/i),
    });
    expect(mockSupabaseState.revision).toBe(3);
  });

  it('13. legitimate new student creation still succeeds when no matching student exists', () => {
    const newAdmId = '00000000-0000-4000-8000-000000000501';
    store.admissions = [makeBaseAdmission({ id: newAdmId, student_id: undefined, admission_number: 'ADM-2026-0099' })];
    store.students = [];

    store.reconcileAdmissionsAndStudents();

    expect(store.students).toHaveLength(1);
    expect(store.students[0].admission_id).toBe(newAdmId);
    expect(store.admissions[0].student_id).toBe(store.students[0].id);
  });

  it('14-15. server-side idempotency returns cached result for same key and rejects different payload', () => {
    const key = `adm-idem-${Date.now()}`;
    const payloadA = { email: 'new@example.invalid', course_id: 'c1', initial_payment_amount: 10000 };
    const payloadB = { email: 'new@example.invalid', course_id: 'c1', initial_payment_amount: 20000 };

    const first = idempotencyService.acquire(key, ACTOR.id, 'default', payloadA, 'admission_create');
    expect(first.isExisting).toBe(false);

    expect(() =>
      idempotencyService.acquire(key, ACTOR.id, 'default', payloadB, 'admission_create')
    ).toThrow(IdempotencyConflictError);

    idempotencyService.complete(key, ACTOR.id, 'default', { success: true, id: 'adm-1' }, 'admission_create');
    const replay = idempotencyService.acquire(key, ACTOR.id, 'default', payloadA, 'admission_create');
    expect(replay.isExisting).toBe(true);
    expect(replay.result).toEqual({ success: true, id: 'adm-1' });
  });

  it('16-19. client preserves idempotency key on retryable errors, clears on 400, and deduplicates rapid double-click', async () => {
    const seenKeys: string[] = [];
    let mode: 'timeout' | 'validation' | 'ok' = 'timeout';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: any, init: any) => {
        const body = JSON.parse(init.body);
        seenKeys.push(body.idempotency_key);
        if (mode === 'timeout') {
          return new Response(JSON.stringify({ success: false, error: 'Gateway timeout' }), { status: 504 });
        }
        if (mode === 'validation') {
          return new Response(JSON.stringify({ success: false, error: 'Invalid email' }), { status: 400 });
        }
        return new Response(
          JSON.stringify({ success: true, result: { admission: { id: 'adm-ok' } } }),
          { status: 200 }
        );
      })
    );

    const input: any = {
      email: 'retry-test@example.invalid',
      course_id: 'course-retry-1',
      admission_date: '2026-12-31',
      phone: '+91 90000 00001',
      discount: 0,
      initial_payment_amount: 5000,
      payment_mode: 'UPI',
      transaction_reference: '12345',
    };

    // Rapid double-click shares a single in-flight request
    const [r1, r2] = await Promise.allSettled([
      paymentWorkflowClient.createAdmission(input),
      paymentWorkflowClient.createAdmission(input),
    ]);
    expect(r1.status).toBe('rejected');
    expect(r2.status).toBe('rejected');
    expect(seenKeys).toHaveLength(1);

    // Retry after 504 preserves the exact same idempotency key
    mode = 'ok';
    await paymentWorkflowClient.createAdmission(input);
    expect(seenKeys).toHaveLength(2);
    expect(seenKeys[1]).toBe(seenKeys[0]);

    // Deterministic 400 clears the key so next submission gets a new one
    mode = 'validation';
    await expect(paymentWorkflowClient.createAdmission(input)).rejects.toThrow(/Invalid email/);
    mode = 'ok';
    await paymentWorkflowClient.createAdmission(input);
    expect(seenKeys[3]).not.toBe(seenKeys[2]);
  });

  it('26. workflow revision conflict (40001) maps to 409 and does not advance revision', async () => {
    mockSupabaseState.commitError = {
      code: '40001',
      message: 'Conflict: workflow revision changed',
    };
    await expect(paymentTransaction(ACTOR, async () => true)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringMatching(/updated by another user/i),
    });
    expect(mockSupabaseState.revision).toBe(3);
  });

  it('27. UI admission modal emits only one error toast on failed submission', () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'components/admissions/new-admission-modal.tsx'),
      'utf8'
    );
    expect(modalSource).not.toContain("toast.error('Error creating admission'");
    expect(modalSource).toContain("toast.error('Admission failed'");
  });

  it('28. ADMISSION_WORKFLOW_COLUMNS does not request non-existent public.admissions.student_id', () => {
    const projSource = fs.readFileSync(
      path.resolve(process.cwd(), 'lib/db/projections.ts'),
      'utf8'
    );
    const match = projSource.match(/export const ADMISSION_WORKFLOW_COLUMNS =\s*'([^']+)'/);
    expect(match).toBeTruthy();
    const cols = match![1].split(',').map((c) => c.trim());
    expect(cols).not.toContain('student_id');
  });
});
