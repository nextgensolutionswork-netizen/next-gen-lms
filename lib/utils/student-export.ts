/**
 * Formats the Consultant column for Enrolled Students CSV export:
 * - Returns the assigned consultant name when present (trimmed).
 * - For Personal Training courses without an assigned consultant, returns "Not Assigned".
 * - For Normal Training and other courses without a consultant, returns "N/A".
 */
export function formatStudentExportConsultant(
  courseName?: string | null,
  consultantName?: string | null
): string {
  const trimmedConsultant = (consultantName ?? '').trim();
  if (trimmedConsultant) return trimmedConsultant;

  const normalizedCourse = (courseName ?? '').trim().toUpperCase();
  if (normalizedCourse.includes('PERSONAL TRAINING')) {
    return 'Not Assigned';
  }
  return 'N/A';
}
