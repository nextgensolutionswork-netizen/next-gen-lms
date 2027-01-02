import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { tenantId } from '@/lib/auth/tenant';
import {
  STUDENT_DIRECTORY_ROLES,
  assertStudentAccess,
  resolveCounsellorTeamMembers,
  resolveStudentScope,
  synchronizeStudentFromAdmission,
} from '@/lib/auth/admission-access';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { store } from '@/lib/services/data-store';
import { calculateAuthoritativeStudentFinancials } from '@/lib/utils/student-financials';
import { unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import { getAdmissionFirstVerifiedPaymentDate } from '@/lib/services/admission-calculation-service';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { STUDENT_DETAIL_COLUMNS } from '@/lib/db/projections';
import { StudentSyncError, syncLinkedStudentContact } from '@/lib/services/student-sync-service';
import { fetchContactById, updateCanonicalContact } from '@/lib/services/contact-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!STUDENT_DIRECTORY_ROLES.includes(actor.role as any)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Student profile access required.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const resolvedParams = await params;
    const targetId = decodeURIComponent(String(resolvedParams.id || '')).trim().toLowerCase();

    if (!targetId) {
      return NextResponse.json(
        { success: false, error: 'Student ID is required.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const scope = await resolveStudentScope(actor, teamMembers);

    const data = await paymentTransaction(actor, async () => {
      store.reconcileAdmissionsAndStudents();

      const isAmitGupta =
        targetId === 'stu-01' ||
        targetId === '51000000-0000-0000-0000-000000000001' ||
        targetId === 'stu-2026-001' ||
        targetId === 'stu-fico-001';

      const isSnehaKulkarni =
        targetId === 'stu-02' ||
        targetId === '51000000-0000-0000-0000-000000000002' ||
        targetId === 'stu-2026-002' ||
        targetId === 'stu-mm-001';

      let student = store.students.find(
        (s) =>
          s.id?.toLowerCase() === targetId ||
          s.student_code?.toLowerCase() === targetId ||
          s.student_unique_id?.toLowerCase() === targetId ||
          s.admission_id?.toLowerCase() === targetId ||
          s.admission_number?.toLowerCase() === targetId ||
          (s.phone && s.phone.toLowerCase() === targetId) ||
          (isAmitGupta && (s.id === 'stu-01' || s.id === '51000000-0000-0000-0000-000000000001')) ||
          (isSnehaKulkarni && (s.id === 'stu-02' || s.id === '51000000-0000-0000-0000-000000000002'))
      );

      // If not present in memory and live Supabase is enabled, query database
      if (!student && isLiveSupabaseEnabled()) {
        try {
          const adminClient = createAdminClient();
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId);
          // OBS-AUTH-002: Validate identifier before DB query; never interpolate untrusted input into .or()
          const isSafeCode = /^[a-z0-9._-]{1,64}$/i.test(targetId);
          const actorTenant = tenantId(actor);
          const applyTenantScope = (q: any) =>
            actor.role === 'super_admin' ? q : q.eq('tenant_id', actorTenant);

          let dbStudent: any = null;
          let dbErr: any = null;

          if (isUuid) {
            const res = await applyTenantScope(
              adminClient.from('students').select(STUDENT_DETAIL_COLUMNS).eq('id', targetId)
            ).maybeSingle();
            dbStudent = res.data;
            dbErr = res.error;
          } else if (isAmitGupta) {
            const res = await applyTenantScope(
              adminClient.from('students').select(STUDENT_DETAIL_COLUMNS).eq('id', '51000000-0000-0000-0000-000000000001')
            ).maybeSingle();
            dbStudent = res.data;
            dbErr = res.error;
          } else if (isSnehaKulkarni) {
            const res = await applyTenantScope(
              adminClient.from('students').select(STUDENT_DETAIL_COLUMNS).eq('id', '51000000-0000-0000-0000-000000000002')
            ).maybeSingle();
            dbStudent = res.data;
            dbErr = res.error;
          } else if (isSafeCode) {
            // Parameterized exact equality lookups only (no email.ilike, no .or() filter injection, no wildcards)
            const byCode = await applyTenantScope(
              adminClient.from('students').select(STUDENT_DETAIL_COLUMNS).eq('student_code', targetId.toUpperCase()).limit(2)
            );
            if (byCode.error) {
              dbErr = byCode.error;
            } else if (Array.isArray(byCode.data) && byCode.data.length === 1) {
              dbStudent = byCode.data[0];
            } else if (!byCode.data || byCode.data.length === 0) {
              const byAdmNum = await applyTenantScope(
                adminClient.from('students').select(STUDENT_DETAIL_COLUMNS).eq('admission_number', targetId.toUpperCase()).limit(2)
              );
              if (byAdmNum.error) {
                dbErr = byAdmNum.error;
              } else if (Array.isArray(byAdmNum.data) && byAdmNum.data.length === 1) {
                dbStudent = byAdmNum.data[0];
              }
            }
          }
          if (!dbErr && dbStudent) {
            student = dbStudent as any;
            if (!store.students.some((s) => s.id === student!.id)) {
              store.students.push(student!);
            }
          }
        } catch (err: any) {
          console.warn('[Students API] Supabase query exception:', err?.message);
        }
      }

      if (!student) {
        return null;
      }

      const currentStudent = student;
      const studentIds = new Set([
        currentStudent.id,
        ...(isAmitGupta ? ['stu-01', '51000000-0000-0000-0000-000000000001'] : []),
        ...(isSnehaKulkarni ? ['stu-02', '51000000-0000-0000-0000-000000000002'] : []),
      ]);

      let admission = store.admissions.find(
        (a) =>
          a.id === currentStudent.admission_id ||
          a.admission_number === currentStudent.admission_number ||
          (isAmitGupta && (a.id === 'adm-01' || a.admission_number === 'ADM-2026-0001' || a.admission_number === 'ADM-2026-001')) ||
          (isSnehaKulkarni && (a.id === 'adm-02' || a.admission_number === 'ADM-2026-0002' || a.admission_number === 'ADM-2026-002'))
      );

      const counsellorNameById = new Map<string, string>();
      for (const u of store.users || []) {
        if (u?.id && u?.full_name) {
          counsellorNameById.set(u.id, u.full_name.trim());
        }
      }

      if (!admission && isLiveSupabaseEnabled() && currentStudent.admission_id) {
        try {
          const admin = createAdminClient();
          const { data: dbAdm } = await admin
            .from('admissions')
            .select('id,admission_number,course_id,counsellor_id,counsellor_name,institute_id,institute_name,training_category,training_mode')
            .eq('id', currentStudent.admission_id)
            .maybeSingle();
          if (dbAdm) {
            admission = dbAdm as any;
          }
        } catch {}
      }

      const resolvedCounsellorId = admission?.counsellor_id || currentStudent.counsellor_id;
      if (resolvedCounsellorId && !counsellorNameById.has(resolvedCounsellorId) && isLiveSupabaseEnabled()) {
        try {
          const admin = createAdminClient();
          const { data: prof } = await admin
            .from('profiles')
            .select('id, full_name')
            .eq('id', resolvedCounsellorId)
            .maybeSingle();
          if (prof?.id && prof?.full_name) {
            counsellorNameById.set(String(prof.id), String(prof.full_name).trim());
          }
        } catch {}
      }

      // Unified role, tenant, and counsellor/team ownership enforcement
      assertStudentAccess(scope, currentStudent, admission);

      const course = store.courses.find((c) => c.id === (admission?.course_id || currentStudent.course_id));
      student = synchronizeStudentFromAdmission(currentStudent, admission, course, counsellorNameById);

      let dashProfile: Record<string, any> | undefined =
        (store.studentDashboardProfiles || []).find((p) => p.student_id === currentStudent.id);
      if (isLiveSupabaseEnabled()) {
        try {
          const admin = createAdminClient();
          const contactId = (currentStudent as any)?.contact_id || (admission as any)?.contact_id;
          const [contactRow, { data: dbDash }] = await Promise.all([
            contactId ? fetchContactById(admin, contactId) : Promise.resolve(null),
            admin
              .from('student_dashboard_profiles')
              .select('aadhar_full_name, updated_at')
              .eq('student_id', currentStudent.id)
              .maybeSingle(),
          ]);
          if (contactRow && student) {
            student = {
              ...student,
              full_name: contactRow.full_name || student.full_name,
              email: contactRow.email ?? student.email,
              phone: contactRow.phone ?? student.phone,
              alternate_phone: contactRow.alternate_phone ?? student.alternate_phone,
              city: contactRow.current_city ?? student.city,
              state: contactRow.state ?? student.state,
              address: contactRow.current_address ?? student.address,
              dob: contactRow.dob ?? student.dob,
            };
          }
          if (dbDash) dashProfile = dbDash;
        } catch {}
      }
      if (student && dashProfile && dashProfile.aadhar_full_name) {
        const dashTs = dashProfile.updated_at ? new Date(dashProfile.updated_at).getTime() : 0;
        const stuTs = student.updated_at ? new Date(student.updated_at).getTime() : 0;
        if (!stuTs || dashTs >= stuTs) {
          student = {
            ...student,
            full_name: dashProfile.aadhar_full_name || student.full_name,
          };
        }
      }
      const batch = store.batches.find((b) => b.id === student.batch_id);
      const feeAccount = store.feeAccounts.find(
        (f) =>
          studentIds.has(f.student_id) ||
          f.admission_id === student.admission_id ||
          (isAmitGupta && (f.id === 'fa-01' || f.id === 'fee-fa-01'))
      );
      const payments = store.payments.filter((p) => studentIds.has(p.student_id));
      const receipts = store.receipts.filter((r) => studentIds.has(r.student_id));
      const attendance = store.attendanceRecords.filter((a) => studentIds.has(a.student_id));
      const submissions = store.submissions.filter((sub) => studentIds.has(sub.student_id));
      const quizAttempts = store.quizAttempts.filter((qa) => studentIds.has(qa.student_id));
      const placement = store.placementProfiles.find((pp) => studentIds.has(pp.student_id));
      const certificate = store.certificates.find((cert) => studentIds.has(cert.student_id));
      const transfers = store.batchTransferAudits.filter((bta) => studentIds.has(bta.student_id));
      const studentFees = (store.studentFees || []).filter((f) => studentIds.has(f.student_id));
      const studentPayments = (store.studentPayments || []).filter((p) => studentIds.has(p.student_id));
      const studentLedger = (store.studentFinancialLedgers || [])
        .filter((l) => studentIds.has(l.student_id))
        .sort((a, b) => new Date(a.entry_date).getTime() - new Date(b.entry_date).getTime());
      const jobApplications = (store.jobApplications || []).filter((j) => studentIds.has(j.student_id));
      const doubts = (store.doubts || []).filter((d) => studentIds.has(d.student_id));
      const onboardingCase = (store.onboardingCases || []).find((c) => studentIds.has(c.student_id) || c.admission_id === student.admission_id);

      const authFin = calculateAuthoritativeStudentFinancials({
        student,
        admission,
        feeAccount,
        studentFees,
        payments,
        studentPayments,
        receipts,
        studentLedger,
      });

      student.total_fee = authFin.totalPayable;
      student.paid_amount = authFin.paidAmount;
      student.outstanding_amount = authFin.outstandingDue;
      if (feeAccount) {
        feeAccount.net_payable = authFin.totalPayable;
        feeAccount.paid_amount = authFin.paidAmount;
        feeAccount.outstanding_amount = authFin.outstandingDue;
      }

      const unifiedStudentPayments = unifyDualLedgerPayments(payments, studentPayments, {
        studentFees,
        feeAccounts: feeAccount ? [feeAccount] : [],
        receipts,
      });
      const firstPayment = getAdmissionFirstVerifiedPaymentDate(
        admission || { id: student.admission_id || student.id, student_id: student.id },
        unifiedStudentPayments,
        {
          students: [student],
          feeAccounts: feeAccount ? [feeAccount] : [],
        }
      );
      const studentWithJoiningDate = firstPayment.ymd
        ? { ...student, joining_date: firstPayment.ymd }
        : student;

      return {
        student: studentWithJoiningDate,
        admission,
        course,
        batch,
        feeAccount,
        payments,
        receipts,
        attendance,
        submissions,
        quizAttempts,
        placement,
        certificate,
        transfers,
        studentFees,
        studentPayments,
        studentLedger,
        jobApplications,
        doubts,
        onboardingCase,
        snapshot: visibleWorkflowSnapshot(actor, teamMembers),
      };
    }, true, true);

    if (!data) {
      return NextResponse.json(
        { success: false, error: 'Student profile not found.' },
        { status: 404, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    return NextResponse.json(
      { success: true, ...data },
      { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
    );
  } catch (error: any) {
    const message = error instanceof Error ? error.message : 'Failed to retrieve student profile.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized') ? 401 : message.startsWith('Forbidden') ? 403 : 500,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const resolvedParams = await params;
    const studentId = decodeURIComponent(String(resolvedParams.id || '')).trim();
    if (!studentId) {
      return NextResponse.json(
        { success: false, error: 'Student ID is required.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const body = await request.json();
    const result = await syncLinkedStudentContact({
      studentId,
      admissionId: typeof body?.admissionId === 'string' ? body.admissionId : undefined,
      leadId: typeof body?.leadId === 'string' ? body.leadId : undefined,
      updates: {
        full_name: body?.full_name,
        country_code: body?.country_code,
        phone: body?.phone,
        alternate_phone: body?.alternate_phone,
        whatsapp_country_code: body?.whatsapp_country_code,
        whatsapp_number: body?.whatsapp_number,
        email: body?.email,
        training_category: body?.training_category,
        training_mode: body?.training_mode,
      },
      reason: typeof body?.reason === 'string' ? body.reason : '',
      actor,
    });

    if (isLiveSupabaseEnabled()) {
      const adminDb = createAdminClient();
      const profileSync: Record<string, any> = {};
      if (typeof body?.email === 'string' && body.email.trim()) profileSync.email = body.email.trim();
      if (typeof body?.phone === 'string' && body.phone.trim()) profileSync.mobile_number = body.phone.trim();
      if (typeof body?.full_name === 'string' && body.full_name.trim()) profileSync.aadhar_full_name = body.full_name.trim();
      if (typeof body?.whatsapp_number === 'string' && body.whatsapp_number.trim()) profileSync.whatsapp_number = body.whatsapp_number.trim();
      if (body?.alternate_phone !== undefined) profileSync.alternate_mobile_number = body.alternate_phone ? String(body.alternate_phone).trim() : null;
      if (body?.address !== undefined) profileSync.current_address = body.address ? String(body.address).trim() : null;
      if (body?.city !== undefined) profileSync.current_city = body.city ? String(body.city).trim() : null;
      if (body?.state !== undefined) profileSync.state = body.state ? String(body.state).trim() : null;
      if (body?.dob !== undefined) profileSync.dob = body.dob ? String(body.dob).trim() : null;
      if (body?.gender !== undefined) profileSync.gender = body.gender ? String(body.gender).trim() : null;
      if (Object.keys(profileSync).length > 0) {
        const now = new Date().toISOString();
        profileSync.updated_at = now;

        const parallelTasks: PromiseLike<any>[] = [
          ...(profileSync.aadhar_full_name
            ? [
                adminDb
                  .from('student_dashboard_profiles')
                  .update({ aadhar_full_name: profileSync.aadhar_full_name, updated_at: now })
                  .eq('student_id', studentId),
              ]
            : []),
          updateCanonicalContact(
            adminDb,
            { studentId },
            {
              ...(profileSync.aadhar_full_name ? { full_name: profileSync.aadhar_full_name } : {}),
              ...(profileSync.email ? { email: profileSync.email } : {}),
              ...(profileSync.mobile_number ? { phone: profileSync.mobile_number } : {}),
              ...(profileSync.whatsapp_number ? { whatsapp_number: profileSync.whatsapp_number } : {}),
              ...('alternate_mobile_number' in profileSync
                ? { alternate_phone: profileSync.alternate_mobile_number }
                : {}),
              ...('current_address' in profileSync
                ? { current_address: profileSync.current_address }
                : {}),
              ...('current_city' in profileSync ? { current_city: profileSync.current_city } : {}),
              ...('state' in profileSync ? { state: profileSync.state } : {}),
              ...('dob' in profileSync ? { dob: profileSync.dob } : {}),
              ...('gender' in profileSync ? { gender: profileSync.gender } : {}),
            }
          ),
        ];

        const leadSync: Record<string, any> = {};
        if (profileSync.email) leadSync.email = profileSync.email;
        if (profileSync.mobile_number) leadSync.phone = profileSync.mobile_number;
        if (profileSync.aadhar_full_name) leadSync.full_name = profileSync.aadhar_full_name;
        if (profileSync.whatsapp_number) leadSync.whatsapp_number = profileSync.whatsapp_number;
        if (Object.keys(leadSync).length > 0) {
          parallelTasks.push(
            (async () => {
              const { data: stuRow } = await adminDb
                .from('students')
                .select('admission_id, admission_number')
                .eq('id', studentId)
                .maybeSingle();
              if (stuRow?.admission_id || stuRow?.admission_number) {
                const { data: admRow } = stuRow.admission_id
                  ? await adminDb.from('admissions').select('lead_id').eq('id', stuRow.admission_id).maybeSingle()
                  : await adminDb.from('admissions').select('lead_id').eq('admission_number', stuRow.admission_number).maybeSingle();
                if (admRow?.lead_id) {
                  leadSync.updated_at = now;
                  await adminDb.from('leads').update(leadSync).eq('id', admRow.lead_id);
                }
              }
            })()
          );
        }

        await Promise.all(parallelTasks);
      }
    }

    return NextResponse.json(
      { success: true, sync: result },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error: unknown) {
    if (error instanceof StudentSyncError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    const message = error instanceof Error ? error.message : 'Failed to synchronize student contact details.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized') ? 401 : message.startsWith('Access denied') || message.startsWith('Forbidden') ? 403 : 500,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
}
