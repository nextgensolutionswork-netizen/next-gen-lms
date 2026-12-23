'use client';

import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import type { TimesheetEntryStatus, TimesheetSubmissionStatus } from '@/types';

const STATUS_MAP: Record<
  TimesheetEntryStatus | TimesheetSubmissionStatus,
  { label: string; variant: 'secondary' | 'default' | 'warning' | 'success' | 'danger' }
> = {
  DRAFT: { label: 'Draft', variant: 'secondary' },
  SAVED: { label: 'Saved', variant: 'default' },
  SUBMITTED: { label: 'Submitted', variant: 'warning' },
  APPROVED: { label: 'Approved', variant: 'success' },
  RETURNED: { label: 'Returned', variant: 'danger' },
};

export function TimesheetStatusBadge({
  status,
  className,
}: {
  status: TimesheetEntryStatus | TimesheetSubmissionStatus | string;
  className?: string;
}) {
  const cfg = STATUS_MAP[status as TimesheetEntryStatus] || {
    label: status || 'Unknown',
    variant: 'secondary' as const,
  };
  return (
    <Badge variant={cfg.variant} className={className}>
      {cfg.label}
    </Badge>
  );
}
