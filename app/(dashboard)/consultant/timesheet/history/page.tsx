'use client';

import * as React from 'react';
import Link from 'next/link';
import { History, Plus } from 'lucide-react';
import { AppPageContainer, AppPageHeader } from '@/components/ui/app-design-system';
import { Button } from '@/components/ui/button';
import { ActivityHistoryTable } from '@/components/timesheets/activity-history-table';

export default function TimesheetHistoryPage() {
  return (
    <AppPageContainer>
      <AppPageHeader
        title="Activity History"
        description="Search, filter, edit drafts, and export your consultant timesheet activities."
        icon={History}
        actions={
          <Link href="/consultant/timesheet/add">
            <Button className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white" size="sm">
              <Plus className="h-4 w-4 mr-1.5" />
              Add Activity
            </Button>
          </Link>
        }
      />
      <ActivityHistoryTable showConsultantColumn={true} />
    </AppPageContainer>
  );
}
