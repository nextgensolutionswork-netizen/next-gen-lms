import * as React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  Skeleton,
  TableSkeleton,
  FilterBarSkeleton,
  ActionButtonsSkeleton,
  KpiCardSkeleton,
  PaginationSkeleton,
  TabBarSkeleton,
  ChartSkeleton,
} from '@/components/ui/skeleton';
import { Sidebar } from '@/components/layout/sidebar';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/crm/leads',
}));

vi.mock('@/components/providers/auth-provider', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', full_name: 'Operations Admin', email: 'admin@erp.com' },
    role: 'admin',
    isLoading: false,
    logout: vi.fn(),
    hydrateServerUser: vi.fn(),
    hasPermission: () => true,
  }),
}));

describe('P1.1 CLS & Layout Stability Skeletons', () => {
  it('renders Skeleton with aria-hidden and reduced-motion support', () => {
    const html = renderToString(<Skeleton className="h-4 w-24" />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('motion-reduce:animate-none');
  });

  it('renders TableSkeleton with requested rows, columns, and dimension classes', () => {
    const html = renderToString(
      <table>
        <tbody>
          <TableSkeleton columns={9} rows={12} rowClassName="h-[54px]" cellClassName="px-3.5 py-2.5" />
        </tbody>
      </table>
    );
    const rowMatches = html.match(/<tr /g) ?? [];
    const cellMatches = html.match(/<td /g) ?? [];
    expect(rowMatches).toHaveLength(12);
    expect(cellMatches).toHaveLength(108);
    expect(html).toContain('h-[54px]');
    expect(html).toContain('px-3.5 py-2.5');
    expect(html).toContain('aria-hidden="true"');
  });

  it('renders KpiCardSkeleton, PaginationSkeleton, TabBarSkeleton, and ChartSkeleton with stable min-heights', () => {
    const kpiHtml = renderToString(<KpiCardSkeleton count={4} />);
    const pagHtml = renderToString(<PaginationSkeleton />);
    const tabHtml = renderToString(<TabBarSkeleton tabs={3} />);
    const chartHtml = renderToString(<ChartSkeleton />);
    const filterHtml = renderToString(<FilterBarSkeleton pills={4} controls={2} />);
    const actionHtml = renderToString(<ActionButtonsSkeleton count={3} />);

    expect(kpiHtml).toContain('min-h-[96px]');
    expect(kpiHtml).toContain('aria-hidden="true"');
    expect(pagHtml).toContain('min-h-[56px]');
    expect(pagHtml).toContain('aria-hidden="true"');
    expect(tabHtml).toContain('min-h-[44px]');
    expect(tabHtml).toContain('aria-hidden="true"');
    expect(chartHtml).toContain('min-h-[260px]');
    expect(chartHtml).toContain('aria-hidden="true"');
    expect(filterHtml).toContain('aria-hidden="true"');
    expect(actionHtml).toContain('aria-hidden="true"');
  });

  it('initializes Sidebar open section from pathname on SSR to prevent hydration accordion shift', () => {
    const html = renderToString(
      <Sidebar currentRole="admin" currentUserName="Operations Admin" />
    );
    // On /crm/leads, CRM links should be expanded on initial SSR render
    expect(html).toContain('/crm/leads');
    expect(html).toContain('/crm/followups');
  });
});
