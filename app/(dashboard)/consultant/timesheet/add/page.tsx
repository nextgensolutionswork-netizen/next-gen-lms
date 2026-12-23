'use client';

import * as React from 'react';
import Link from 'next/link';
import { Clock, ArrowLeft } from 'lucide-react';
import { AppPageContainer, AppPageHeader } from '@/components/ui/app-design-system';
import { Button } from '@/components/ui/button';
import { ActivityForm } from '@/components/timesheets/activity-form';

export default function AddTimesheetActivityPage() {
  return (
    <AppPageContainer>
      <AppPageHeader
        title="Add Timesheet Activity"
        description="Log a new consultant support or internal activity using manual time entry or the live timer."
        icon={Clock}
        actions={
          <Link href="/consultant/timesheet">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Back to My Timesheet
            </Button>
          </Link>
        }
      />
      <ActivityForm />
    </AppPageContainer>
  );
}
