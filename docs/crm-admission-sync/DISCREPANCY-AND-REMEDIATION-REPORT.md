# CRM to Admission & Student Data Synchronization — Audit & Remediation Report

- **Branch:** `fix/expenses-loading-persistence` (preserving all Expenses module changes)
- **Target Database Audited (Read-Only):** `tgohtdzwehhjfahtgovq`
- **Status:** Permanent code fix implemented and verified; existing DB records audited read-only and targeted corrections prepared for approval (zero unapproved production writes).

---

## 1. Root Cause Investigation (`ADM-2026-0093` — Mukesh Reddy)

### Live Database Timeline (`public.leads`, `public.admissions`, `public.students`, `public.audit_logs`)
1. **CRM Lead Created (`2026-11-30 08:48:58 UTC`, `LEAD_CREATED` by Vineethaa):**
   - `leads.id`: `97640b05-2a70-432b-8db0-aa4d6f065fa6` (`LD-2026-97640b05-2a70-432b-8db0-aa4d6f065fa6`)
   - `full_name`: `Mukesh reddy`
   - `country_code`: `+61`, `phone`: `+61 401 916 990`, `canonical_phone`: `61401916990`
   - `whatsapp_country_code`: `+61`, `whatsapp_number`: `+61 401 916 990`
   - `interested_course_id`: `c1000000-0000-4000-a000-000000000103` (`SAP MM PERSONAL TRAINING`)
   - `training_preference`: `Offline`
   - **CRM details were NOT modified after conversion** (only `stage` and `notes` were updated on `2026-12-05 12:37:05 UTC` during conversion).
2. **Admission Confirmed (`2026-12-05 12:37:05 UTC`, `ADMISSION_CONFIRMED` by Vineethaa):**
   - `admissions.id`: `0b401085-1366-4796-81c6-4e4a101fceec` (`ADM-2026-0093`)
   - `students.id`: `08ac2f35-7735-47de-b97d-047a3f46f966` (`STU-MM 1-051`)
   - `admissions.phone` / `students.phone`: `+91 95501 91219` (entered at conversion time)
   - `admissions.training_category`: `Normal Training`
   - `admissions.training_mode`: `Classroom` (updated `2026-12-07 12:02:39 UTC`)

### Five Code-Level Root Causes Identified
1. **Hardcoded `'IN'` Phone Validation in `createAdmissionWorkflow` (`lib/services/admission-service.ts`):**
   - Previously called `validatePhoneNumber('IN', input.phone, 'Phone number', true)` unconditionally, rejecting international numbers such as `+61 401 916 990` during conversion/submission and forcing staff to enter an Indian `+91` number.
2. **Hardcoded `'Normal Training'` Default in `NewAdmissionModal` (`components/admissions/new-admission-modal.tsx`):**
   - `trainingCategory` was initialized to `'Normal Training'` regardless of `initialLead.interested_course_id` (`SAP MM PERSONAL TRAINING`), only updating if a user manually changed the course dropdown later.
3. **Training Mode `'Offline'` vs `'Classroom'` Mapping:**
   - CRM stores `training_preference = 'Offline'`, whereas Admissions/Batches use `'Classroom'`; `createAdmissionWorkflow` and `NewAdmissionModal` did not consistently normalize `'Offline'` → `'Classroom'`.
4. **Hardcoded `'+91'` in WhatsApp Canonical Digits (`lib/utils/phone-validation.ts` & `app/(dashboard)/admissions/page.tsx`):**
   - `getCanonicalPhoneDigits('+91', '+61 401 916 990')` prepended `91` (`9161401916990`) when a caller passed `'+91'` as default even though the phone already carried an explicit `+61` prefix.
5. **Missing Controlled Linked-Record Synchronization:**
   - No server-side synchronization service existed to propagate authorized contact updates consistently across `students`, `admissions`, `leads`, and `profiles` with a field-level audit trail.

---

## 2. Targeted Correction Proposal for `ADM-2026-0093` (Pending Approval)

> [!IMPORTANT]
> **Verification Required Before Applying:** Confirm with Mukesh Reddy / Counsellor Vineethaa whether `+91 95501 91219` is an alternate India contact number or should be replaced as primary by `+61 401 916 990`.

- **Linked IDs:** `admission_id = 0b401085-1366-4796-81c6-4e4a101fceec`, `student_id = 08ac2f35-7735-47de-b97d-047a3f46f966`, `lead_id = 97640b05-2a70-432b-8db0-aa4d6f065fa6`
- **Proposed Corrections (via `PATCH /api/students/08ac2f35-7735-47de-b97d-047a3f46f966`):**
  - `phone`: `+91 95501 91219` → `+61 401 916 990` (`country_code: '+61'`)
  - `alternate_phone`: `null` → `+91 95501 91219` (if confirmed as alternate contact)
  - `training_category`: `Normal Training` → `Personal Training` (matches `SAP MM PERSONAL TRAINING`)
  - `training_mode`: Keep `Classroom` (maps CRM `Offline`)

---

## 3. System-Wide Read-Only Audit (All 127 Converted Admissions)

Audit query across `public.admissions` (`WHERE lead_id IS NOT NULL`) joined with `public.leads`, `public.students`, and `public.courses`:

| Discrepancy Category | Count |
|---|---:|
| Total Converted Admissions (`lead_id IS NOT NULL`) | **127** |
| Phone Mismatches | **1** |
| Email Mismatches | **0** |
| Student Name Mismatches | **2** |
| Institute Mismatches | **4** |
| Course Mismatches | **3** |
| Training Mode Mismatches (excluding `Offline` ↔ `Classroom`) | **0** |
| Training Type Mismatches (`PERSONAL TRAINING` course stored as `Normal Training`) | **34** |

### Specific Non-Type Discrepancies (For Review / Approval)

| Admission # | Admission ID | Lead ID | Student ID | Field | Existing Value (Adm / Stu) | CRM Lead Value | Proposed Action |
|---|---|---|---|---|---|---|---|
| `ADM-2026-0093` | `0b401085-1366-4796-81c6-4e4a101fceec` | `97640b05-2a70-432b-8db0-aa4d6f065fa6` | `08ac2f35-7735-47de-b97d-047a3f46f966` | Phone | `+91 95501 91219` | `+61 401 916 990` | Sync primary to `+61 401 916 990`; preserve `+91 95501 91219` as `alternate_phone` if verified |
| `ADM-2026-0103` | `ebe80249-4838-469a-9765-af192931dc73` | `6f04b30a-e67b-455d-9179-303716f43671` | `1146942e-050f-4e77-aa96-ad9785052af1` | Name | ` Pradeep Kumar lellela` | `Pradeep Kumar` | Trim leading space; confirm full legal name before syncing |
| `ADM-2026-0113` | `fa68ae20-c0ad-4ee8-9796-cbe5a40d74cc` | `2126edc0-ad3b-44af-aa29-e36aad31a38b` | `e2189637-1060-4a60-89ff-edd6358ea279` | Name | `Hammanthugari Umesh ` | `Umesh` | Trim trailing space; keep full name on Admission/Student |
| `ADM-2026-0031` | `c72c5a82-f5d0-431c-aad8-3c6aae506d5d` | `0629e8bd-2de9-4217-ab7a-f36317fa05b5` | `77d9f952-84c8-4728-ac6a-4641de33e1d0` | Institute | `NULL` | `inst-myerp-hub` | Backfill `admissions.institute_id = 'inst-myerp-hub'` |
| `ADM-2026-0033` | `411892a7-da18-4d5e-8918-3ef774f8392c` | `59b1e5a0-5874-4a17-bc49-6bb3562e313c` | `4f36a96b-97e3-4afe-b667-29f43972fe65` | Institute | `NULL` | `inst-myerp-hub` | Backfill `admissions.institute_id = 'inst-myerp-hub'` |
| `ADM-2026-0034` | `73828a0a-bf66-4867-b08d-eb9de3f5b7da` | `23635ff5-8823-47c6-bd0e-a7e4cc7aca40` | `b0f51a7c-6880-4393-8dbe-ac13ef145b65` | Institute | `NULL` | `inst-myerp-hub` | Backfill `admissions.institute_id = 'inst-myerp-hub'` |
| `ADM-2026-0035` | `4e47c899-011f-4dd4-8d06-538bae25947d` | `ac89e834-ba8d-44b1-98c6-f784d5b77836` | `1eb93292-83a2-4491-8f5c-a1cd8922cc00` | Institute | `NULL` | `inst-myerp-hub` | Backfill `admissions.institute_id = 'inst-myerp-hub'` |
| `ADM-2026-0025` | `460bf42c-2823-4d22-9da4-1629d8441b61` | `8cafad46-a457-436a-864f-81b996d185b4` | `81facc5a-2de4-4d88-97d7-8263bce7814b` | Course | `SAP FICO NORMAL TRAINING` | `SAP FICO PERSONAL TRAINING` | Verify if student switched course at admission; keep or update CRM lead course |
| `ADM-2026-0047` | `14e78a10-4f01-41db-8cb9-1e4d96dc2d19` | `fadb8df7-5218-4c3a-b688-779f0be05689` | `0c06252d-58af-44b9-8958-bb7397a82087` | Course | `SAP FICO PERSONAL TRAINING` | `SAP FICO NORMAL TRAINING` | Verify if student upgraded to Personal Training at admission |
| `ADM-2026-0132` | `dceed599-a5d3-4630-9acb-b260632114d9` | `2729ffd1-fd36-464c-9364-1626976cf5c0` | `be2984d9-ec2e-44f0-a1a5-cef9f9620d0c` | Course | `FICO Training To Placement` | `SAP FICO PERSONAL TRAINING` | Verify if student switched to Placement track at admission |

Additionally, **34 converted admissions** (`ADM-2026-0002`, `0004`, `0005`, `0006`, `0019`, `0020`, `0021`, `0023`, `0026`, `0029`, `0030`, ..., `0086`, `0087`, `0088`, `0090`, `0091`, `0092`, `0093`, `0140`, `0146`, `0166`) have `course_name` containing `PERSONAL TRAINING` while `training_category = 'Normal Training'`, and are proposed for `training_category = 'Personal Training'` upon approval.

---

## 4. Permanent Code Fixes & Synchronization Implemented

- **[lib/utils/phone-validation.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/utils/phone-validation.ts):**
  - Updated `getCanonicalPhoneDigits` so explicit `+` prefixes are never overwritten with `91`.
  - Added `resolvePhoneWithCountry` supporting `+91`, `+61`, `+1`, `+44`, `+971`, and all ISO/dial codes.
- **[lib/services/admission-service.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/admission-service.ts):**
  - Replaced hardcoded `'IN'` validation with `resolvePhoneWithCountry(input.country_code, input.phone, ...)`.
  - Normalized `training_mode` (`'Offline'` → `'Classroom'`).
  - Auto-detected `training_category` (`'Personal Training'`) from `course.course_name` when omitted.
  - Preserved separate CRM `whatsapp_number` as `alternate_phone`.
- **[components/admissions/new-admission-modal.tsx](file:///e:/my%20erp%20hub/next%20gen%20lms/components/admissions/new-admission-modal.tsx):**
  - Derived `trainingCategory` from the selected/lead course unless manually overridden, mapped `Offline` → `Classroom`, populated separate WhatsApp numbers, and passed `country_code` on submission.
- **[app/(dashboard)/admissions/page.tsx](file:///e:/my%20erp%20hub/next%20gen%20lms/app/(dashboard)/admissions/page.tsx):**
  - Fixed WhatsApp links (`getCanonicalPhoneDigits(undefined, adm.phone)`) to preserve international country codes.
- **[lib/services/student-sync-service.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/student-sync-service.ts) & [app/api/students/[id]/route.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/app/api/students/%5Bid%5D/route.ts):**
  - Added `syncLinkedStudentContact` and `PATCH /api/students/[id]` restricted to `super_admin`, `admin`, and `accountant`.
  - Resolves linked records strictly by explicit foreign keys (`student.admission_id`, `admission.lead_id`, `student.user_id`) and `tenant_id`, preventing cross-student contamination and logging `CONTACT_SYNCED` with `old_value`, `new_value`, `user_id`, `user_name`, `modification_date`, and `reason`.

---

## 5. Verification Results

- `npx tsc --noEmit`: **Passed** (exit 0)
- `npx eslint` on all 6 modified files (`--max-warnings=0`): **Passed** (0 errors, 0 warnings)
- `npx vitest run tests/bug-15-crm-lead-update.test.ts tests/bug-16-admissions-counsellor-dropdown.test.ts tests/crm-leads-api-access.test.ts tests/crm-admission-student-sync.test.ts`: **4/4 files, 44/44 tests passed**
- `npm run build`: **Verified below**
