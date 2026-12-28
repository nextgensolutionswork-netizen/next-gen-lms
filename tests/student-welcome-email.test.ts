import { describe, expect, it, afterEach } from 'vitest';
import {
  buildStudentWelcomeEmailHtml,
  buildStudentWelcomeEmailSubject,
  DEFAULT_STUDENT_TEMP_PASSWORD,
  PRODUCTION_STUDENT_LOGIN_URL,
} from '@/lib/services/notification-service';
import {
  MY_ERP_HUB_POWERED_BY,
  resolveInstituteEmailBrand,
} from '@/lib/constants/branding';
import { provisionStudentLmsAccount } from '@/lib/services/onboarding-service';
import { store } from '@/lib/services/data-store';

describe('Student Welcome Email Redesign & Default Login Credentials', () => {
  it('formats welcome email subject dynamically without Orientation Kit', () => {
    expect(buildStudentWelcomeEmailSubject('SAP FICO PERSONAL TRAINING')).toBe(
      'Welcome to Next-Gen ERP: SAP FICO PERSONAL TRAINING'
    );
    expect(buildStudentWelcomeEmailSubject('FICO Training To Placement')).toBe(
      'Welcome to Next-Gen ERP: FICO Training To Placement'
    );
    expect(buildStudentWelcomeEmailSubject('  FICO Direct Placement  ')).toBe(
      'Welcome to Next-Gen ERP: FICO Direct Placement'
    );
    expect(buildStudentWelcomeEmailSubject('')).toBe('Welcome to Next-Gen ERP');
    expect(buildStudentWelcomeEmailSubject('SAP FICO PERSONAL TRAINING')).not.toMatch(
      /orientation kit/i
    );
  });

  it('resolves distinct branding and subjects for MyERP Hub, Next-Gen, and Tecopad', () => {
    const myErp = resolveInstituteEmailBrand('inst-myerp-hub');
    const nextGen = resolveInstituteEmailBrand('inst-nextgen');
    const tecopad = resolveInstituteEmailBrand('inst-tecopad');

    expect(myErp?.headerName).toBe('MY ERP HUB');
    expect(myErp?.poweredBy).toBe(MY_ERP_HUB_POWERED_BY);
    expect(buildStudentWelcomeEmailSubject('SAP FICO PERSONAL TRAINING', myErp!)).toBe(
      'Welcome to MyERP Hub: SAP FICO PERSONAL TRAINING'
    );

    expect(nextGen?.headerName).toBe('NEXT-GEN ERP SOLUTIONS');
    expect(nextGen?.poweredBy).toBeNull();
    expect(buildStudentWelcomeEmailSubject('SAP MM', nextGen!)).toBe(
      'Welcome to Next-Gen ERP Solutions: SAP MM'
    );

    expect(tecopad?.headerName).toBe('TECOPAD');
    expect(tecopad?.poweredBy).toBeNull();
    expect(buildStudentWelcomeEmailSubject('SAP ABAP', tecopad!)).toBe(
      'Welcome to Tecopad: SAP ABAP'
    );

    // Missing or invalid institute must return null (never default to another institute)
    expect(resolveInstituteEmailBrand(null, null)).toBeNull();
    expect(resolveInstituteEmailBrand('inst-unknown', 'Unknown Academy')).toBeNull();

    const tecopadHtml = buildStudentWelcomeEmailHtml({
      studentName: 'Kiran',
      studentEmail: 'kiran@example.com',
      courseName: 'SAP ABAP',
      admissionNumber: 'ADM-TEC-01',
      instituteBrand: tecopad,
      isNewAccount: true,
      defaultPassword: DEFAULT_STUDENT_TEMP_PASSWORD,
    });
    expect(tecopadHtml).toContain('>TECOPAD<');
    expect(tecopadHtml).not.toContain('NEXT-GEN ERP SOLUTIONS');
    expect(tecopadHtml).not.toContain(MY_ERP_HUB_POWERED_BY);
    expect(tecopadHtml).toContain('Nextgen@123');

    const myErpHtml = buildStudentWelcomeEmailHtml({
      studentName: 'Rohan',
      studentEmail: 'rohan@example.com',
      courseName: 'SAP FICO PERSONAL TRAINING',
      admissionNumber: 'ADM-MYE-01',
      instituteBrand: myErp,
      isNewAccount: true,
      defaultPassword: DEFAULT_STUDENT_TEMP_PASSWORD,
    });
    expect(myErpHtml).toContain('>MY ERP HUB<');
    expect(myErpHtml).toContain(MY_ERP_HUB_POWERED_BY);
    expect(myErpHtml).not.toContain('TECOPAD');
  });

  it('completely removes Orientation & Batch Information and shows default password for new accounts', () => {
    const html = buildStudentWelcomeEmailHtml({
      studentName: 'Aarav Sharma',
      studentEmail: 'aarav.sharma@example.com',
      courseName: 'SAP FICO Training To Placement',
      admissionNumber: 'ADM-2026-0042',
      batchName: 'SAP Core Batch',
      orientationDate: '2026-12-30',
      orientationMode: 'Online',
      coordinatorName: 'Onboarding Team',
      portalUrl: PRODUCTION_STUDENT_LOGIN_URL,
      isNewAccount: true,
      defaultPassword: DEFAULT_STUDENT_TEMP_PASSWORD,
    });

    // Required content
    expect(html).toContain('NEXT-GEN ERP SOLUTIONS');
    expect(html).toContain('Dear <strong>Aarav Sharma</strong>');
    expect(html).toContain('SAP FICO Training To Placement');
    expect(html).toContain('ADM-2026-0042');
    expect(html).toContain('STUDENT LOGIN CREDENTIALS');
    expect(html).toContain('User ID / Email:');
    expect(html).toContain('aarav.sharma@example.com');
    expect(html).toContain('Default Password:');
    expect(html).toContain('Nextgen@123');
    expect(html).toContain('change this default password immediately after your first login');
    expect(html).toContain('LMS Student Portal Access:');
    expect(html).toContain('Log In to Student Portal');
    expect(html).toContain('https://next-gen-lms-omega.vercel.app/login');

    // Removed section must be completely absent
    expect(html).not.toContain('Orientation & Batch Information');
    expect(html).not.toContain('Orientation &amp; Batch Information');
    expect(html).not.toContain('Assigned Batch:');
    expect(html).not.toContain('Orientation Schedule:');
    expect(html).not.toContain('Onboarding Coordinator:');
    expect(html).not.toContain('Allocated prior to induction');
    expect(html).not.toContain('Scheduled soon by coordinator');
  });

  it('never displays default password for existing student accounts', () => {
    const html = buildStudentWelcomeEmailHtml({
      studentName: 'Priya Patel',
      studentEmail: 'priya.patel@example.com',
      courseName: 'SAP FICO Direct Placement',
      admissionNumber: 'ADM-2026-0099',
      isNewAccount: false,
      defaultPassword: DEFAULT_STUDENT_TEMP_PASSWORD,
    });

    expect(html).toContain('STUDENT LOGIN CREDENTIALS');
    expect(html).toContain('priya.patel@example.com');
    expect(html).not.toContain('Nextgen@123');
    expect(html).not.toContain('Default Password:');
    expect(html).toContain('Forgot Password');
  });

  it('escapes dynamic HTML fields to prevent injection', () => {
    const html = buildStudentWelcomeEmailHtml({
      studentName: '<script>alert(1)</script>',
      studentEmail: 'safe@example.com',
      courseName: 'SAP & S/4HANA',
      admissionNumber: 'ADM-"1"',
      isNewAccount: false,
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('SAP &amp; S/4HANA');
  });

  describe('provisionStudentLmsAccount safety guards', () => {
    const prevCases = store.onboardingCases;
    const prevAdmissions = store.admissions;
    const adminActor = {
      id: 'usr-admin-test',
      email: 'admin@test.com',
      full_name: 'Admin User',
      role: 'admin' as const,
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    afterEach(() => {
      store.onboardingCases = prevCases;
      store.admissions = prevAdmissions;
    });

    it('rejects invalid student email without provisioning or sending credentials', async () => {
      const badCase: any = {
        id: 'onb-bad-email',
        case_number: 'ONB-001',
        tenant_id: 'default',
        student_id: 'stu-bad',
        student_name: 'Bad Email',
        student_email: 'not-an-email',
        admission_id: 'adm-bad',
        admission_number: 'ADM-BAD',
        course_name: 'SAP FICO',
        lms_account_created: false,
        documents: [],
        checklist: {
          fee_verification: { key: 'fee_verification', title: 'Fee', completed: true, mandatory: true },
          lms_account_activation: { key: 'lms_account_activation', title: 'LMS', completed: false, mandatory: true },
          welcome_notification: { key: 'welcome_notification', title: 'Welcome', completed: false, mandatory: true },
        },
      };
      store.onboardingCases = [...prevCases, badCase];
      const result = await provisionStudentLmsAccount('onb-bad-email', adminActor);
      expect(result.success).toBe(false);
      expect(result.message).toMatch(/valid student email/i);
    });

    it('prevents duplicate provisioning/welcome emails for already activated cases', async () => {
      const doneCase: any = {
        id: 'onb-already-active',
        case_number: 'ONB-002',
        tenant_id: 'default',
        student_id: 'stu-done',
        student_name: 'Existing Student',
        student_email: 'existing@example.com',
        admission_id: 'adm-done',
        admission_number: 'ADM-DONE',
        course_name: 'SAP FICO',
        lms_account_created: true,
        documents: [],
        checklist: {
          fee_verification: { key: 'fee_verification', title: 'Fee', completed: true, mandatory: true },
          lms_account_activation: { key: 'lms_account_activation', title: 'LMS', completed: true, mandatory: true },
          welcome_notification: { key: 'welcome_notification', title: 'Welcome', completed: true, mandatory: true },
        },
      };
      store.onboardingCases = [...prevCases, doneCase];
      const result = await provisionStudentLmsAccount('onb-already-active', adminActor);
      expect(result.success).toBe(true);
      expect(result.message).toMatch(/already activated/i);
    });
  });
});
