import { cachedLeads } from './lead-cache';
import { getInstitutes } from './institute-service';
import { matchesCourseId } from './academics-service';
import { createLead } from './crm-service';
import { createAdmissionWorkflow } from './admission-service';
import { feeWorkflowService } from './fee-workflow-service';
import { paymentTransaction } from './payment-workflow-transaction';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { detectPhoneValidationCountry, validatePhoneNumber } from '@/lib/utils/phone-validation';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from './data-store';
import {
  Student,
  Admission,
  StudentFeeAccount,
  Lead,
  LeadStage,
  AttendanceRecord,
  AttendanceStatus,
} from '@/types';
import { generateAdmissionNumber } from '@/lib/utils/formatters';
import { recordAuditLog } from './audit-service';
import { publishRealtimeEvent } from './realtime-service';
import { recalculateStudentAttendancePercentage } from './meeting-attendance-service';
import { isLiveSupabaseEnabled, getDb } from '@/lib/supabase/db';

export type BulkImportEntityType = 'students' | 'leads' | 'attendance';

export interface BulkImportRowError {
  rowNumber: number;
  field: string;
  message: string;
  value?: any;
  severity: 'error' | 'warning';
}

export interface BulkImportPreviewRow {
  rowNumber: number;
  data: Record<string, any>;
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface BulkImportPreviewResult {
  entityType: BulkImportEntityType;
  totalRows: number;
  validRowsCount: number;
  errorRowsCount: number;
  warningRowsCount: number;
  errors: BulkImportRowError[];
  sampleHeaders: string[];
  previewRows: BulkImportPreviewRow[];
}

export interface BulkImportExecutionResult {
  success: boolean;
  entityType: BulkImportEntityType;
  importedCount: number;
  skippedCount: number;
  totalProcessed: number;
  createdIds: string[];
  auditLogId?: string;
  errors: BulkImportRowError[];
}

// ==========================================
// 1. ROBUST CSV & DELIMITER PARSER
// ==========================================

/**
 * Detects delimiter (comma, tab, semicolon) based on first line
 */
export function detectDelimiter(firstLine: string): string {
  const commaCount = (firstLine.match(/,/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;

  if (tabCount > commaCount && tabCount > semiCount) return '\t';
  if (semiCount > commaCount && semiCount > tabCount) return ';';
  return ',';
}

/**
 * Normalizes header keys: e.g. "Full Name" -> "full_name", "Student Code" -> "student_code"
 */
export function normalizeHeaderKey(key: string): string {
  return key
    .replace(/^[\uFEFF\xA0]+/, '') // strip BOM and non-breaking space
    .trim()
    .toLowerCase()
    .replace(/[\s\-\/\.]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

/**
 * RFC 4180 compliant CSV parser with quote escaping, multi-line cells, and BOM support
 */
export function parseCSV(rawText: string): {
  headers: string[];
  normalizedHeaders: string[];
  rows: { rowNumber: number; data: Record<string, string>; raw: string }[];
} {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const lines: string[] = [];
  let currentLine = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (char === '"') {
      currentLine += '"';
      if (inQuotes && nextChar === '"') {
        currentLine += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((char === '\r' && nextChar === '\n') || char === '\n' || char === '\r') {
      if (inQuotes) {
        currentLine += '\n';
      } else {
        if (currentLine.trim().length > 0) {
          lines.push(currentLine);
        }
        currentLine = '';
        if (char === '\r' && nextChar === '\n') i++;
      }
    } else {
      currentLine += char;
    }
  }
  if (currentLine.trim().length > 0) {
    lines.push(currentLine);
  }

  if (lines.length === 0) {
    return { headers: [], normalizedHeaders: [], rows: [] };
  }

  const delimiter = detectDelimiter(lines[0]);

  const cleanCell = (str: string): string => {
    let trimmed = str.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
      trimmed = trimmed.slice(1, -1).replace(/""/g, '"');
    }
    return trimmed;
  };

  // Helper to split a line by delimiter respecting quotes
  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      const nextC = line[i + 1];
      if (c === '"') {
        cell += '"';
        if (inQ && nextC === '"') {
          cell += '"';
          i++;
        } else {
          inQ = !inQ;
        }
      } else if (c === delimiter && !inQ) {
        cells.push(cleanCell(cell));
        cell = '';
      } else {
        cell += c;
      }
    }
    cells.push(cleanCell(cell));
    return cells;
  };

  const rawHeaders = parseLine(lines[0]);
  const normalizedHeaders = rawHeaders.map(normalizeHeaderKey);

  const rows: { rowNumber: number; data: Record<string, string>; raw: string }[] = [];

  for (let r = 1; r < lines.length; r++) {
    const rawLine = lines[r];
    const cells = parseLine(rawLine);
    const rowData: Record<string, string> = {};

    for (let c = 0; c < normalizedHeaders.length; c++) {
      const key = normalizedHeaders[c];
      rowData[key] = cells[c] !== undefined ? cells[c] : '';
    }

    rows.push({
      rowNumber: r + 1, // 1-indexed, line 1 was header
      data: rowData,
      raw: rawLine,
    });
  }

  return {
    headers: rawHeaders,
    normalizedHeaders,
    rows,
  };
}

// ==========================================
// 2. VALIDATION ENGINES
// ==========================================

import { validateEmailAddress } from '@/lib/utils/email-validation';

export function isValidEmail(email: string): boolean {
  return validateEmailAddress(email).isValid;
}

export function isValidPhone(phone: string): boolean {
  const trimmed = String(phone || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('+')) {
    const country = detectPhoneValidationCountry(trimmed);
    const res = validatePhoneNumber(country, trimmed, 'Phone number', true);
    if (res.isValid) return true;
  }
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

/**
 * Validates students import rows
 */
export function validateStudentRows(
  rows: { rowNumber: number; data: Record<string, string> }[]
): {
  validCount: number;
  previewRows: BulkImportPreviewRow[];
  errors: BulkImportRowError[];
} {
  const previewRows: BulkImportPreviewRow[] = [];
  const errors: BulkImportRowError[] = [];
  const seenEmailsInFile = new Set<string>();

  for (const { rowNumber, data } of rows) {
    const rowErrors: string[] = [];
    const rowWarnings: string[] = [];

    const fullName = (
      data.full_name ||
      data.student_name ||
      data.name ||
      data.user_name ||
      (data.first_name ? `${data.first_name} ${data.last_name || ''}`.trim() : '') ||
      ''
    ).trim();
    const email = (data.email || data.user_email || data.email_address || '').toLowerCase().trim();
    const phone = (data.phone || data.mobile || data.phone_number || data.user_phone || data.user_phone_number || '').trim();
    const courseIdentifier = data.course_code || data.course_id || data.course_name || data.course || data.sap_module || '';
    const batchIdentifier = data.batch_code || data.batch_id || data.batch_name || data.batch || '';
    const courseFeeRaw = data.course_fee || data.fee || data.total_fee || '40000';
    const paidAmountRaw = data.paid_amount || data.paid || '0';

    // 1. Full name validation
    if (!fullName || fullName.trim().length < 2) {
      const msg = 'Full name is required (minimum 2 characters)';
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'full_name', message: msg, severity: 'error' });
    }

    // 2. Email validation
    if (!email) {
      const msg = 'Email address is required';
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'email', message: msg, severity: 'error' });
    } else if (!isValidEmail(email)) {
      const msg = `Invalid email format: "${email}"`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'email', message: msg, value: email, severity: 'error' });
    } else {
      // Check duplicate within file
      if (seenEmailsInFile.has(email)) {
        const msg = `Duplicate email "${email}" found in multiple rows of this import file`;
        rowErrors.push(msg);
        errors.push({ rowNumber, field: 'email', message: msg, value: email, severity: 'error' });
      } else {
        seenEmailsInFile.add(email);
      }

      // Check duplicate in database
      const existingStudent = store.students.find((s) => s.email.toLowerCase() === email);
      if (existingStudent) {
        const msg = `Student with email "${email}" already exists (Code: ${existingStudent.student_code})`;
        rowWarnings.push(msg);
        errors.push({ rowNumber, field: 'email', message: msg, value: email, severity: 'warning' });
      }
    }

    // 3. Phone validation
    if (!phone) {
      const msg = 'Phone number is required';
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'phone', message: msg, severity: 'error' });
    } else if (!isValidPhone(phone)) {
      const msg = `Invalid phone number: "${phone}" (minimum 10 digits required)`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'phone', message: msg, value: phone, severity: 'error' });
    }

    // 4. Course validation (never silently fall back to courses[0] when an unknown course was explicitly given)
    const matchedCourse = (store.courses || []).find(
      (c) =>
        c.id.toLowerCase() === courseIdentifier.toLowerCase() ||
        matchesCourseId(c.id, courseIdentifier) ||
        c.course_code.toLowerCase() === courseIdentifier.toLowerCase() ||
        c.course_name.toLowerCase() === courseIdentifier.toLowerCase() ||
        (courseIdentifier.trim().length >= 3 && c.course_name.toLowerCase().includes(courseIdentifier.toLowerCase()))
    );
    const course = courseIdentifier.trim()
      ? matchedCourse
      : (store.courses && store.courses.length > 0 ? store.courses[0] : undefined);

    if (courseIdentifier.trim() && !course) {
      const msg = `Course not found for identifier "${courseIdentifier}"`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'course_code', message: msg, value: courseIdentifier, severity: 'error' });
    } else if (!courseIdentifier && course) {
      const msg = `Course not specified, defaulting to "${course?.course_name}"`;
      rowWarnings.push(msg);
      errors.push({ rowNumber, field: 'course_code', message: msg, severity: 'warning' });
    }

    // 5. Batch validation (match within selected course and spare capacity when batchIdentifier omitted)
    const cleanBatchRef = (batchIdentifier || '').trim().toLowerCase();
    const batch = cleanBatchRef
      ? (store.batches || []).find(
          (b) =>
            b.id.toLowerCase() === cleanBatchRef ||
            b.batch_code.toLowerCase() === cleanBatchRef ||
            b.batch_name.toLowerCase().includes(cleanBatchRef)
        )
      : (store.batches || []).find(
          (b) =>
            (!course || b.course_id === course.id) &&
            (b.current_enrolled || 0) < (b.maximum_capacity ?? 25)
        );

    // 6. Fee validation
    const feeNum = parseFloat(courseFeeRaw.replace(/[^0-9.]/g, '')) || 40000;
    const paidNum = parseFloat(paidAmountRaw.replace(/[^0-9.]/g, '')) || 0;
    if (paidNum > feeNum) {
      const msg = `Paid amount (₹${paidNum}) cannot exceed total course fee (₹${feeNum})`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'paid_amount', message: msg, severity: 'error' });
    }

    const isValid = rowErrors.length === 0;

    previewRows.push({
      rowNumber,
      data: {
        full_name: fullName,
        email,
        phone,
        course_id: course?.id,
        course_name: course?.course_name,
        batch_id: batch?.id,
        batch_name: batch?.batch_name,
        course_fee: feeNum,
        paid_amount: paidNum,
        address: data.address || data.city || 'Hyderabad, India',
        city: data.city || 'Hyderabad',
      },
      isValid,
      errors: rowErrors,
      warnings: rowWarnings,
    });
  }

  const validCount = previewRows.filter((r) => r.isValid).length;
  return { validCount, previewRows, errors };
}

/**
 * Validates leads import rows
 */
export function validateLeadRows(
  rows: { rowNumber: number; data: Record<string, string> }[]
): {
  validCount: number;
  previewRows: BulkImportPreviewRow[];
  errors: BulkImportRowError[];
} {
  const previewRows: BulkImportPreviewRow[] = [];
  const errors: BulkImportRowError[] = [];
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();

  const validStages: LeadStage[] = [
    'New',
    'Contacted',
    'Follow-up',
    'Demo Scheduled',
    'Demo Attended',
    'Interested',
    'Not Interested',
    'Converted',
    'Lost',
  ];

  for (const { rowNumber, data } of rows) {
    const rowErrors: string[] = [];
    const rowWarnings: string[] = [];

    const fullName = (
      data.full_name ||
      data.lead_name ||
      data.name ||
      data.user_name ||
      (data.first_name ? `${data.first_name} ${data.last_name || ''}`.trim() : '') ||
      ''
    ).trim();

    const email = (
      data.email ||
      data.user_email ||
      data.email_address ||
      ''
    ).toLowerCase().trim();

    const phone = (
      data.phone ||
      data.mobile ||
      data.phone_number ||
      data.user_phone ||
      data.user_phone_number ||
      ''
    ).trim();

    const courseIdentifier =
      data.course_code ||
      data.course_name ||
      data.course ||
      data.sap_module ||
      data.interested_course ||
      data.interested_course_name ||
      '';

    let leadSource = data.lead_source || data.source;
    if (!leadSource) {
      if (data.campaign_name) {
        const platform = data.platform ? `${data.platform.toUpperCase()} ` : '';
        leadSource = `${platform}Ads (${data.campaign_name})`;
      } else if (data.platform) {
        leadSource = `Meta Ads (${data.platform})`;
      } else {
        leadSource = 'Meta/Google Ads Bulk Import';
      }
    }

    const stageInput = (data.stage || 'New') as LeadStage;
    const experienceRaw = data.experience_years || data.experience || data.work_experience || '0';

    let rowNotes = data.notes;
    if (!rowNotes) {
      const metaDetails: string[] = [];
      if (data.campaign_name) metaDetails.push(`Campaign: ${data.campaign_name}`);
      if (data.ad_name) metaDetails.push(`Ad: ${data.ad_name}`);
      if (data.adset_name) metaDetails.push(`AdSet: ${data.adset_name}`);
      if (data.form_name) metaDetails.push(`Form: ${data.form_name}`);
      if (data.platform) metaDetails.push(`Platform: ${data.platform}`);
      rowNotes = metaDetails.length > 0 ? metaDetails.join(' | ') : `Imported via Bulk CSV at ${new Date().toISOString()}`;
    }

    // 1. Full name validation
    if (!fullName || fullName.trim().length < 2) {
      const msg = 'Lead full name is required';
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'full_name', message: msg, severity: 'error' });
    }

    // 2. Email or Phone validation
    if (!email && !phone) {
      const msg = 'Either email or phone number is mandatory for lead capture';
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'contact', message: msg, severity: 'error' });
    }

    if (email) {
      if (!isValidEmail(email)) {
        const msg = `Invalid email format: "${email}"`;
        rowErrors.push(msg);
        errors.push({ rowNumber, field: 'email', message: msg, value: email, severity: 'error' });
      } else if (seenEmails.has(email)) {
        const msg = `Duplicate email "${email}" in import file`;
        rowWarnings.push(msg);
        errors.push({ rowNumber, field: 'email', message: msg, value: email, severity: 'warning' });
      } else {
        seenEmails.add(email);
        const existingLead = cachedLeads().find((l) => l.email.toLowerCase() === email);
        if (existingLead) {
          const msg = `Lead with email "${email}" already exists (Code: ${existingLead.lead_code})`;
          rowWarnings.push(msg);
          errors.push({ rowNumber, field: 'email', message: msg, value: email, severity: 'warning' });
        }
      }
    }

    if (phone) {
      if (!isValidPhone(phone)) {
        const msg = `Invalid phone number: "${phone}"`;
        rowErrors.push(msg);
        errors.push({ rowNumber, field: 'phone', message: msg, value: phone, severity: 'error' });
      } else if (seenPhones.has(phone)) {
        const msg = `Duplicate phone "${phone}" in import file`;
        rowWarnings.push(msg);
        errors.push({ rowNumber, field: 'phone', message: msg, value: phone, severity: 'warning' });
      } else {
        seenPhones.add(phone);
      }
    }

    // 3. Stage validation
    const matchedStage = validStages.find(
      (s) => s.toLowerCase() === stageInput.toLowerCase()
    ) || 'New';

    // 4. Course lookup (authoritative Course Master — never silently fall back to courses[0])
    const cleanCourseRef = (courseIdentifier || '').trim();
    let course: (typeof store.courses)[number] | undefined;
    if (cleanCourseRef) {
      course = (store.courses || []).find(
        (c) =>
          c.id.toLowerCase() === cleanCourseRef.toLowerCase() ||
          matchesCourseId(c.id, cleanCourseRef) ||
          c.course_code.toLowerCase() === cleanCourseRef.toLowerCase() ||
          c.course_name.toLowerCase() === cleanCourseRef.toLowerCase() ||
          c.course_name.toLowerCase().includes(cleanCourseRef.toLowerCase())
      );
      if (!course) {
        const msg = `Invalid course "${cleanCourseRef}". Course must match an active course in Course Master.`;
        rowErrors.push(msg);
        errors.push({ rowNumber, field: 'course_code', message: msg, value: cleanCourseRef, severity: 'error' });
      }
    }

    const expYears = parseInt(experienceRaw, 10) || 0;

    // 5. Institute validation (if provided in CSV)
    const rawInstitute = (data.institute || data.institute_name || data.institute_id || data.brand || '').trim();
    let matchedInstituteId: string | undefined;
    let matchedInstituteName: string | undefined;
    if (rawInstitute) {
      const activeInstitutes = getInstitutes({ activeOnly: true });
      const normalizeInst = (v: string) => v.trim().toLowerCase().replace(/\s+/g, '');
      const normalizedRawInst = normalizeInst(rawInstitute);
      const instMatch = activeInstitutes.find(
        (i) =>
          i.id.toLowerCase() === rawInstitute.toLowerCase() ||
          normalizeInst(i.name) === normalizedRawInst ||
          (i.code && normalizeInst(i.code) === normalizedRawInst)
      );
      if (!instMatch) {
        const msg = `Invalid or inactive institute "${rawInstitute}". Active options: ${activeInstitutes.map((i) => i.name).join(', ')}`;
        rowErrors.push(msg);
        errors.push({ rowNumber, field: 'institute', message: msg, value: rawInstitute, severity: 'error' });
      } else {
        matchedInstituteId = instMatch.id;
        matchedInstituteName = instMatch.name;
      }
    }

    const isValid = rowErrors.length === 0;

    previewRows.push({
      rowNumber,
      data: {
        full_name: fullName,
        email,
        phone,
        institute_id: matchedInstituteId,
        institute_name: matchedInstituteName,
        interested_course_id: course?.id,
        interested_course_name: course?.course_name,
        lead_source: leadSource,
        stage: matchedStage,
        experience_years: expYears,
        notes: rowNotes,
      },
      isValid,
      errors: rowErrors,
      warnings: rowWarnings,
    });
  }

  const validCount = previewRows.filter((r) => r.isValid).length;
  return { validCount, previewRows, errors };
}

/**
 * Validates attendance records import rows
 */
export function validateAttendanceRows(
  rows: { rowNumber: number; data: Record<string, string> }[]
): {
  validCount: number;
  previewRows: BulkImportPreviewRow[];
  errors: BulkImportRowError[];
} {
  const previewRows: BulkImportPreviewRow[] = [];
  const errors: BulkImportRowError[] = [];
  const validStatuses: AttendanceStatus[] = ['Present', 'Absent', 'Late', 'Excused'];

  for (const { rowNumber, data } of rows) {
    const rowErrors: string[] = [];
    const rowWarnings: string[] = [];

    const studentIdentifier = (
      data.student_code ||
      data.student_id ||
      data.email ||
      data.student_name ||
      ''
    ).trim();

    const attendanceDate = data.attendance_date || data.date || new Date().toISOString().slice(0, 10);
    const rawStatus = (data.status || 'Present').trim();
    const durationMinutes = parseInt(data.duration_minutes || data.duration || '60', 10);

    // 1. Student identification: prioritize unique system identifiers
    let student = store.students.find(
      (s) =>
        s.student_code.toLowerCase() === studentIdentifier.toLowerCase() ||
        s.id.toLowerCase() === studentIdentifier.toLowerCase() ||
        s.email.toLowerCase() === studentIdentifier.toLowerCase()
    );

    // If not matched by unique ID, check by full name with multiple-student ambiguity detection
    if (!student && studentIdentifier) {
      const matchingByName = store.students.filter(
        (s) => (s.full_name || '').toLowerCase() === studentIdentifier.toLowerCase()
      );
      if (matchingByName.length === 1) {
        student = matchingByName[0];
      } else if (matchingByName.length > 1) {
        const msg = `Ambiguous student name "${studentIdentifier}". ${matchingByName.length} distinct students share this name. Please identify by unique student code or email.`;
        rowErrors.push(msg);
        errors.push({ rowNumber, field: 'student_code', message: msg, severity: 'error' });
      }
    }

    if (!studentIdentifier) {
      const msg = 'Student identifier (student_code or email) is required';
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'student_code', message: msg, severity: 'error' });
    } else if (!student) {
      const msg = `Student not found matching: "${studentIdentifier}"`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'student_code', message: msg, value: studentIdentifier, severity: 'error' });
    }

    // 2. Status validation
    const matchedStatus = validStatuses.find(
      (s) => s.toLowerCase() === rawStatus.toLowerCase()
    );

    if (!matchedStatus) {
      const msg = `Invalid status "${rawStatus}". Must be Present, Absent, Late, or Excused`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'status', message: msg, value: rawStatus, severity: 'error' });
    }

    // 3. Date validation
    if (isNaN(new Date(attendanceDate).getTime())) {
      const msg = `Invalid attendance date: "${attendanceDate}"`;
      rowErrors.push(msg);
      errors.push({ rowNumber, field: 'attendance_date', message: msg, value: attendanceDate, severity: 'error' });
    }

    // Session lookup or default session
    const session =
      store.classSessions.find(
        (cs) =>
          cs.id === data.session_id ||
          (student && cs.batch_id === student.batch_id && cs.session_date === attendanceDate)
      ) || store.classSessions[0];

    const isValid = rowErrors.length === 0;

    previewRows.push({
      rowNumber,
      data: {
        student_id: student?.id,
        student_name: student?.full_name,
        student_code: student?.student_code,
        session_id: session?.id,
        batch_id: student?.batch_id || session?.batch_id,
        attendance_date: attendanceDate,
        status: matchedStatus || 'Present',
        duration_minutes: durationMinutes,
        source: 'Manual',
        notes: data.notes || 'Imported via Bulk CSV Attendance Register',
      },
      isValid,
      errors: rowErrors,
      warnings: rowWarnings,
    });
  }

  const validCount = previewRows.filter((r) => r.isValid).length;
  return { validCount, previewRows, errors };
}

// ==========================================
// 3. PREVIEW & EXECUTE SERVICE API
// ==========================================

/**
 * Parses and previews bulk import without committing changes
 */
export function previewBulkImport(
  entityType: BulkImportEntityType,
  csvContent: string
): BulkImportPreviewResult {
  const { headers, rows } = parseCSV(csvContent);

  if (rows.length === 0) {
    return {
      entityType,
      totalRows: 0,
      validRowsCount: 0,
      errorRowsCount: 0,
      warningRowsCount: 0,
      errors: [
        {
          rowNumber: 0,
          field: 'file',
          message: 'The uploaded CSV file is empty or contains only headers.',
          severity: 'error',
        },
      ],
      sampleHeaders: headers,
      previewRows: [],
    };
  }

  let validationResult: {
    validCount: number;
    previewRows: BulkImportPreviewRow[];
    errors: BulkImportRowError[];
  };

  switch (entityType) {
    case 'students':
      validationResult = validateStudentRows(rows);
      break;
    case 'leads':
      validationResult = validateLeadRows(rows);
      break;
    case 'attendance':
      validationResult = validateAttendanceRows(rows);
      break;
    default:
      throw new Error(`Unsupported entity type: ${entityType}`);
  }

  const errorRowsCount = validationResult.previewRows.filter((r) => !r.isValid).length;
  const warningRowsCount = validationResult.errors.filter((e) => e.severity === 'warning').length;

  return {
    entityType,
    totalRows: rows.length,
    validRowsCount: validationResult.validCount,
    errorRowsCount,
    warningRowsCount,
    errors: validationResult.errors,
    sampleHeaders: headers,
    previewRows: validationResult.previewRows,
  };
}

/**
 * Commits valid rows to store, generates audit log, and dispatches realtime event
 */
export async function executeBulkImport(
  entityType: BulkImportEntityType,
  csvContent: string,
  userId: string = 'usr-admin',
  userName: string = 'Operations Head',
  options: { skipInvalidRows?: boolean } = {},
  actor?: import('@/types').UserProfile
): Promise<BulkImportExecutionResult> {
  const preview = previewBulkImport(entityType, csvContent);

  if (preview.totalRows === 0) {
    return {
      success: false,
      entityType,
      importedCount: 0,
      skippedCount: 0,
      totalProcessed: 0,
      createdIds: [],
      errors: preview.errors,
    };
  }

  if (preview.errorRowsCount > 0 && !options.skipInvalidRows) {
    return {
      success: false,
      entityType,
      importedCount: 0,
      skippedCount: preview.totalRows,
      totalProcessed: preview.totalRows,
      createdIds: [],
      errors: preview.errors,
    };
  }

  const rowsToImport = options.skipInvalidRows
    ? preview.previewRows.filter((r) => r.isValid)
    : preview.previewRows;

  const createdIds: string[] = [];
  const errors: BulkImportRowError[] = [...preview.errors.filter((e) => e.severity === 'error')];
  const actingUser =
    actor ||
    (store.users || []).find((u) => u.id === userId && u.is_active !== false) ||
    (store.users || []).find(
      (u) => ['super_admin', 'admin'].includes(u.role) && u.is_active !== false
    ) ||
    ({
      id: userId,
      full_name: userName,
      email: 'admin@erp.local',
      role: 'admin',
      tenant_id: 'default',
      tenant_wide_access: true,
      allowed_institutes: [],
      is_active: true,
    } as any);
  const actingTenant = tenantId(actingUser);
  const admissionActorId =
    (store.users || []).find((u) => u.id === actingUser.id && u.is_active !== false)?.id ||
    (store.users || []).find((u) => u.id === userId && u.is_active !== false)?.id ||
    (store.users || []).find(
      (u) => ['super_admin', 'admin', 'counsellor'].includes(u.role) && u.is_active !== false && tenantId(u) === actingTenant
    )?.id ||
    actingUser.id;

  // Hydrate courses/batches/students from live PostgreSQL before bulk processing when running on serverless runtime
  if (isLiveSupabaseEnabled()) {
    const adminDb = createAdminClient();
    const [{ data: dbCourses }, { data: dbBatches }, { data: dbStudents }, { data: dbAdmissions }] = await Promise.all([
      adminDb.from('courses').select('*'),
      adminDb.from('batches').select('*'),
      adminDb.from('students').select('id, student_code, full_name, email, batch_id, institute_id, tenant_id').eq('tenant_id', actingTenant),
      adminDb.from('admissions').select('id, admission_number, email, course_id, status, institute_id, tenant_id').eq('tenant_id', actingTenant),
    ]);
    if (Array.isArray(dbCourses) && dbCourses.length > 0) {
      store.courses = dbCourses as any;
    }
    if (Array.isArray(dbBatches) && dbBatches.length > 0) {
      store.batches = dbBatches as any;
    }
    if (Array.isArray(dbStudents)) {
      for (const s of dbStudents as any[]) {
        if (!store.students.some((existing) => existing.id === s.id)) {
          store.students.push(s);
        }
      }
    }
    if (Array.isArray(dbAdmissions)) {
      for (const a of dbAdmissions as any[]) {
        if (!store.admissions.some((existing) => existing.id === a.id)) {
          store.admissions.push(a);
        }
      }
    }
  }

  // Execute based on entity type
  if (entityType === 'students') {
    for (const row of rowsToImport) {
      const d = row.data;
      try {
        const created = await paymentTransaction(actingUser, async () => {
          const courseObj = (store.courses || []).find((c) => c.id === d.course_id) || store.courses?.[0];
          if (!d.course_id && !courseObj) {
            throw new Error('No authoritative course available for bulk student import row.');
          }
          const resolvedCourseId = d.course_id || courseObj!.id;
          const resolvedInstituteId =
            (courseObj as any)?.institute_id ||
            actingUser.institute_id ||
            store.institutes?.[0]?.id ||
            'inst-myerp-hub';

          if (!canAccessInstituteRecord(actingUser, { tenant_id: actingTenant, institute_id: resolvedInstituteId })) {
            throw new Error(`Forbidden: Institute scope prohibits importing into institute "${resolvedInstituteId}".`);
          }

          // Duplicate prevention inside tenant
          const normalizedEmail = String(d.email || '').trim().toLowerCase();
          const duplicateAdm = (store.admissions || []).find(
            (a) =>
              tenantId(a) === actingTenant &&
              (a.email || '').trim().toLowerCase() === normalizedEmail &&
              a.course_id === resolvedCourseId &&
              a.status === 'Confirmed'
          );
          if (duplicateAdm) {
            throw new Error(
              `Duplicate student admission: "${normalizedEmail}" already exists for course "${resolvedCourseId}" (${duplicateAdm.admission_number}).`
            );
          }

          // Ensure a corresponding local directory user profile exists when running offline/local mode
          const userProfileId =
            store.users.find((u) => u.email.toLowerCase() === normalizedEmail)?.id || crypto.randomUUID();
          if (!isLiveSupabaseEnabled() && !store.users.some((u) => u.id === userProfileId)) {
            store.users.push({
              id: userProfileId,
              email: normalizedEmail,
              full_name: d.full_name,
              role: 'student',
              phone: d.phone,
              tenant_id: actingTenant,
              institute_id: resolvedInstituteId,
              is_active: true,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }

          const feeNum = Number(d.course_fee || courseObj?.price || 40000);
          const paidNum = Math.max(0, Number(d.paid_amount || 0));
          const today = new Date().toISOString().slice(0, 10);
          const txRef = paidNum > 0 ? String(90000 + (row.rowNumber % 9999)).slice(0, 5) : undefined;

          const res = await createAdmissionWorkflow(
            {
              student_name: d.full_name,
              phone: d.phone,
              email: normalizedEmail,
              dob: '2000-01-01',
              gender: 'Male',
              address: d.address || 'Hyderabad, India',
              city: d.city || 'Hyderabad',
              education: "Bachelor's Degree",
              experience_years: 0,
              current_employment_status: 'Student',
              course_id: resolvedCourseId,
              batch_id: d.batch_id,
              training_mode: 'Online',
              admission_date: today,
              course_fee: feeNum,
              discount: 0,
              payment_plan: 'Full Payment',
              institute_id: resolvedInstituteId,
              collect_initial_payment: paidNum > 0,
              initial_payment_amount: paidNum > 0 ? paidNum : undefined,
              payment_mode: paidNum > 0 ? 'Bank Transfer' : undefined,
              payment_date: paidNum > 0 ? today : undefined,
              transaction_reference: txRef,
            },
            admissionActorId,
            true
          );

          const createdStudent = res.student;
          if (createdStudent && !isLiveSupabaseEnabled()) {
            createdStudent.user_id = userProfileId;
            // In offline historical CSV import mode, reflect the imported historical paid balance
            if (paidNum > 0) {
              const stuPayment = (store.studentPayments || []).find((p) => p.enrollment_id === res.admission.id);
              if (stuPayment) {
                stuPayment.status = 'Approved';
                stuPayment.verification_status = 'Verified';
                stuPayment.verified_at = new Date().toISOString();
                stuPayment.verification_notes = 'Verified via offline historical bulk CSV import';
              }
              const legacyPay = (store.payments || []).find(
                (p) => p.student_id === createdStudent.id || (p as any).enrollment_id === res.admission.id
              );
              if (legacyPay) {
                legacyPay.status = 'Success';
                (legacyPay as any).verification_status = 'Verified';
              }
              createdStudent.paid_amount = paidNum;
              createdStudent.outstanding_amount = Math.max(0, feeNum - paidNum);
              if (res.feeAccount) {
                res.feeAccount.paid_amount = paidNum;
                res.feeAccount.outstanding_amount = Math.max(0, feeNum - paidNum);
                res.feeAccount.status = paidNum >= feeNum ? 'Paid' : 'Partially Paid';
              }
            }
            store.persistSync();
          }

          return res;
        });

        createdIds.push(created.student?.id || created.admission.id);
      } catch (rowErr: any) {
        const msg = rowErr?.message || `Failed to import student row ${row.rowNumber}`;
        errors.push({ rowNumber: row.rowNumber, field: 'student', message: msg, value: d.email, severity: 'error' });
        if (!options.skipInvalidRows) {
          throw new Error(`Bulk student import aborted on row ${row.rowNumber}: ${msg}`);
        }
      }
    }
  } else if (entityType === 'leads') {
    for (const row of rowsToImport) {
      const d = row.data;
      const count = store.leads.length + 1;
      const leadCode = `LD-2026-${String(count).padStart(3, '0')}`;

      const newLead: Lead = {
        id: crypto.randomUUID(),
        lead_code: leadCode,
        full_name: d.full_name,
        phone: d.phone,
        email: d.email,
        institute_id: d.institute_id,
        institute_name: d.institute_name,
        interested_course_id: d.interested_course_id,
        interested_course_name: d.interested_course_name,
        current_status: 'Imported Prospect',
        experience_years: d.experience_years,
        training_preference: 'Online',
        lead_source: d.lead_source,
        notes: d.notes,
        stage: d.stage,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const saved = await createLead(newLead, actor);
      createdIds.push(saved.id);
    }
  } else if (entityType === 'attendance') {
    for (const row of rowsToImport) {
      const d = row.data;
      const studentObj = (store.students || []).find(
        (s) => s.id === d.student_id || (d.student_code && s.student_code?.toLowerCase() === String(d.student_code).toLowerCase())
      );
      if (studentObj && !canAccessInstituteRecord(actingUser, studentObj as any)) {
        const msg = `Forbidden: Institute scope prohibits attendance import for "${studentObj.full_name}".`;
        errors.push({ rowNumber: row.rowNumber, field: 'student_code', message: msg, severity: 'error' });
        if (!options.skipInvalidRows) throw new Error(msg);
        continue;
      }

      const existing = store.attendanceRecords.find(
        (a) => a.student_id === d.student_id && a.attendance_date === d.attendance_date
      );
      const nowIso = new Date().toISOString();
      let recordToSync: AttendanceRecord;

      if (existing) {
        existing.status = d.status;
        existing.duration_minutes = d.duration_minutes;
        existing.notes = d.notes;
        existing.marked_by = userId;
        existing.marked_by_name = userName;
        existing.marked_at = nowIso;
        recordToSync = existing;
        createdIds.push(existing.id);
      } else {
        const newRecord: AttendanceRecord = {
          id: crypto.randomUUID(),
          student_id: d.student_id,
          student_name: d.student_name,
          batch_id: d.batch_id,
          session_id: d.session_id,
          attendance_date: d.attendance_date,
          status: d.status,
          source: 'Manual',
          duration_minutes: d.duration_minutes,
          notes: d.notes,
          marked_by: userId,
          marked_by_name: userName,
          marked_at: nowIso,
        };
        store.attendanceRecords.push(newRecord);
        recordToSync = newRecord;
        createdIds.push(newRecord.id);
      }

      if (d.student_id) {
        await recalculateStudentAttendancePercentage(d.student_id);
      }

      if (isLiveSupabaseEnabled()) {
        const adminDb = createAdminClient();
        const { error: attErr } = await adminDb.from('attendance').upsert(
          {
            id: recordToSync.id,
            tenant_id: actingTenant,
            student_id: recordToSync.student_id,
            batch_id: recordToSync.batch_id || null,
            session_id: recordToSync.session_id || null,
            attendance_date: recordToSync.attendance_date,
            status: recordToSync.status,
            notes: recordToSync.notes || null,
          },
          { onConflict: 'id' }
        );
        if (attErr) {
          throw new Error(`Failed to persist bulk attendance record in PostgreSQL: ${attErr.message}`);
        }
        if (studentObj) {
          await adminDb
            .from('students')
            .update({ attendance_percentage: studentObj.attendance_percentage })
            .eq('id', studentObj.id);
        }
      } else {
        store.persistSync();
      }
    }
  }

  // Audit Logging
  const audit = await recordAuditLog({
    user_id: userId,
    user_name: userName,
    user_role: 'admin',
    action: 'BULK_DATA_IMPORTED',
    module: entityType === 'students' ? 'ADMISSION' : entityType === 'leads' ? 'CRM' : 'ACADEMICS',
    record_id: `bulk-${entityType}-${Date.now()}`,
    new_value: {
      entityType,
      total_imported: createdIds.length,
      skipped_count: preview.totalRows - createdIds.length,
      created_ids: createdIds.slice(0, 10), // log up to 10 sample ids
    },
  });

  // Real-time broadcast
  publishRealtimeEvent('bulk_import', 'completed', {
    entityType,
    importedCount: createdIds.length,
    userId,
    timestamp: new Date().toISOString(),
  });

  return {
    success: true,
    entityType,
    importedCount: createdIds.length,
    skippedCount: preview.totalRows - createdIds.length,
    totalProcessed: preview.totalRows,
    createdIds,
    auditLogId: audit.id,
    errors,
  };
}

// ==========================================
// 4. SAMPLE TEMPLATE GENERATOR
// ==========================================

export function generateCsvTemplate(entityType: BulkImportEntityType): string {
  switch (entityType) {
    case 'students':
      return [
        'full_name,email,phone,course_code,batch_code,course_fee,paid_amount,address,city',
        'Rohan Verma,rohan.verma@example.com,+91 98765 11223,crs-fico-01,batch-fico-01,40000,20000,"Plot 12, Gachibowli",Hyderabad',
        'Anjali Sharma,anjali.s@example.com,+91 98765 44556,crs-mm-01,batch-mm-01,40000,40000,"Flat 302, Baner",Pune',
      ].join('\n');

    case 'leads':
      return [
        'full_name,email,phone,institute,course_code,lead_source,stage,experience_years,notes',
        'Manish Mehta,manish.m@gmail.com,+91 98888 11111,MyERP Hub,crs-fico-01,Google Ads,New,3,"Interested in weekend SAP FICO fast-track batch"',
        'Pooja Nair,pooja.nair@yahoo.com,+91 98888 22222,NextGen,crs-mm-01,Meta Ads,Contacted,1,"Working in procurement, wants S/4HANA upgrade"',
      ].join('\n');

    case 'attendance':
      return [
        'student_code,attendance_date,status,duration_minutes,notes',
        'STU-FICO-001,2026-03-02,Present,120,"Full attendance for Financial Statement Version session"',
        'STU-MM-002,2026-03-02,Late,55,"Joined after 20 minutes due to connectivity"',
      ].join('\n');

    default:
      return '';
  }
}
