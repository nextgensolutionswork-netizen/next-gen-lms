import type { Batch } from '@/types';

export interface BatchTimingOption {
  value: string;
  label: string;
  startTime: string;
  endTime: string;
  isPersonalTraining?: boolean;
}

export const ASSIGNED_BATCH_TIMING_OPTIONS: readonly BatchTimingOption[] = [
  {
    value: 'Personal Training — Default',
    label: 'Personal Training — Default (6 AM – 10 PM, subject to confirmation)',
    startTime: '06:00',
    endTime: '22:00',
    isPersonalTraining: true,
  },
  { value: '9 AM', label: '9 AM (09:00 – 10:00)', startTime: '09:00', endTime: '10:00' },
  { value: '10 AM', label: '10 AM (10:00 – 11:00)', startTime: '10:00', endTime: '11:00' },
  { value: '11 AM', label: '11 AM (11:00 – 12:00)', startTime: '11:00', endTime: '12:00' },
  { value: '12 PM', label: '12 PM (12:00 – 13:00)', startTime: '12:00', endTime: '13:00' },
  { value: '3 PM', label: '3 PM (15:00 – 16:00)', startTime: '15:00', endTime: '16:00' },
  { value: '4 PM', label: '4 PM (16:00 – 17:00)', startTime: '16:00', endTime: '17:00' },
] as const;

export const PERSONAL_TRAINING_AVAILABILITY_NOTE =
  'Personal Training availability: 6:00 AM to 10:00 PM (subject to confirmation).';

export function filterBatchesByCourseAndInstitute(
  batches: Batch[],
  courseId?: string | null,
  instituteId?: string | null
): Batch[] {
  return (batches || []).filter((b) => {
    if (courseId && b.course_id !== courseId) return false;
    if (instituteId && (b as any).institute_id && (b as any).institute_id !== instituteId) {
      return false;
    }
    return true;
  });
}

export function resolveBatchTimingPreset(preset: string, customStartTime?: string): {
  startTime: string;
  endTime: string;
  shortLabel: string;
  isPersonalTraining: boolean;
} {
  const matched = ASSIGNED_BATCH_TIMING_OPTIONS.find((opt) => opt.value === preset);
  if (matched) {
    return {
      startTime: matched.startTime,
      endTime: matched.endTime,
      shortLabel: matched.isPersonalTraining ? 'PT DEFAULT' : matched.value.replace(/\s+/g, ''),
      isPersonalTraining: Boolean(matched.isPersonalTraining),
    };
  }
  const safeStart = customStartTime && /^\d{2}:\d{2}$/.test(customStartTime) ? customStartTime : '10:00';
  const [hStr, mStr] = safeStart.split(':');
  const endHour = Math.min(23, Number(hStr) + 1);
  return {
    startTime: safeStart,
    endTime: `${String(endHour).padStart(2, '0')}:${mStr}`,
    shortLabel: safeStart,
    isPersonalTraining: false,
  };
}

export function parseLeadExperienceYears(experience?: string | null, experienceYears?: number | null): number {
  if (typeof experienceYears === 'number' && Number.isFinite(experienceYears) && experienceYears >= 0) {
    return experienceYears;
  }
  const exp = String(experience || '').trim();
  if (!exp) return 0;
  const lower = exp.toLowerCase();
  if (lower.includes('fresh')) return 0;
  if (exp === '0–2 Years' || exp === '0-2 Years') return 1;
  if (exp === '2–5 Years' || exp === '2-5 Years') return 3;
  if (exp === '5+ Years') return 5;
  const match = exp.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

export function mapLeadStatusToEmployment(
  currentStatus?: string | null,
  experienceYears?: number
): 'Employed' | 'Unemployed' | 'Student' | 'Career Gap' {
  const s = String(currentStatus || '').trim().toLowerCase();
  if (s.includes('career gap')) return 'Career Gap';
  if (s.includes('student') || s.includes('fresher')) return 'Student';
  if (s.includes('unemployed') || s.includes('job seeker')) return 'Unemployed';
  if (s.includes('working') || s.includes('employed')) return 'Employed';
  return (experienceYears ?? 0) > 0 ? 'Employed' : 'Student';
}
