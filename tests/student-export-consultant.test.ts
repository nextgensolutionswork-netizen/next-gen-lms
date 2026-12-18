import { describe, expect, it } from 'vitest';
import { formatStudentExportConsultant } from '@/lib/utils/student-export';

describe('formatStudentExportConsultant', () => {
  it('returns assigned consultant name trimmed when present', () => {
    expect(formatStudentExportConsultant('SAP FICO PERSONAL TRAINING', '  Gireesh Malarapu  ')).toBe('Gireesh Malarapu');
    expect(formatStudentExportConsultant('SAP FICO NORMAL TRAINING', 'Dileep Kumar')).toBe('Dileep Kumar');
  });

  it('returns "Not Assigned" for SAP FICO PERSONAL TRAINING when consultant is missing or whitespace', () => {
    expect(formatStudentExportConsultant('SAP FICO PERSONAL TRAINING', null)).toBe('Not Assigned');
    expect(formatStudentExportConsultant('SAP FICO PERSONAL TRAINING', '')).toBe('Not Assigned');
    expect(formatStudentExportConsultant('SAP FICO PERSONAL TRAINING', '   ')).toBe('Not Assigned');
  });

  it('returns "N/A" for SAP FICO NORMAL TRAINING and other non-personal courses when consultant is missing', () => {
    expect(formatStudentExportConsultant('SAP FICO NORMAL TRAINING', null)).toBe('N/A');
    expect(formatStudentExportConsultant('SAP FICO NORMAL TRAINING', '')).toBe('N/A');
    expect(formatStudentExportConsultant('SAP MM', undefined)).toBe('N/A');
  });
});
