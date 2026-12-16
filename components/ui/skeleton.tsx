import * as React from 'react';

export function Skeleton({
  className = '',
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse motion-reduce:animate-none rounded bg-slate-200/80 ${className}`}
      {...props}
    />
  );
}

interface TableSkeletonProps {
  columns: number;
  rows?: number;
  rowClassName?: string;
  cellClassName?: string;
}

export function TableSkeleton({
  columns,
  rows = 6,
  rowClassName = '',
  cellClassName = 'px-3.5 py-3',
}: TableSkeletonProps) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rIdx) => (
        <tr key={rIdx} aria-hidden="true" className={`border-b border-slate-100/80 ${rowClassName}`}>
          {Array.from({ length: columns }).map((_, cIdx) => (
            <td key={cIdx} className={cellClassName}>
              {cIdx === 0 ? (
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-2.5 w-20 bg-slate-100" />
                </div>
              ) : cIdx === columns - 1 ? (
                <div className="flex justify-end gap-1.5">
                  <Skeleton className="h-7 w-7 rounded-md" />
                </div>
              ) : (
                <Skeleton
                  className={`h-3.5 ${
                    cIdx % 3 === 0 ? 'w-24' : cIdx % 2 === 0 ? 'w-20' : 'w-16'
                  }`}
                />
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

interface KpiCardSkeletonProps {
  count?: number;
  className?: string;
  gridClassName?: string;
}

export function KpiCardSkeleton({
  count = 4,
  className = 'bg-white rounded-xl border border-slate-200 p-4 shadow-sm min-h-[96px]',
  gridClassName = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4',
}: KpiCardSkeletonProps) {
  return (
    <div aria-hidden="true" className={gridClassName}>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className={className}>
          <Skeleton className="h-3 w-24 mb-3" />
          <Skeleton className="h-7 w-28 mb-2" />
          <Skeleton className="h-3 w-20 bg-slate-100" />
        </div>
      ))}
    </div>
  );
}

export function PaginationSkeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 bg-slate-50/40 min-h-[56px] ${className}`}
    >
      <Skeleton className="h-4 w-44" />
      <div className="flex items-center gap-2">
        <Skeleton className="h-8 w-20 rounded-lg" />
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
    </div>
  );
}

export function TabBarSkeleton({ tabs = 3 }: { tabs?: number }) {
  return (
    <div aria-hidden="true" className="flex items-center gap-2 border-b border-slate-200 pb-2 min-h-[44px]">
      {Array.from({ length: tabs }).map((_, idx) => (
        <Skeleton key={idx} className="h-9 w-28 rounded-lg" />
      ))}
    </div>
  );
}

export function ChartSkeleton({ heightClass = 'min-h-[260px]' }: { heightClass?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`w-full rounded-xl border border-slate-200 bg-white p-4 ${heightClass} flex flex-col justify-between`}
    >
      <Skeleton className="h-4 w-36" />
      <div className="flex-1 flex items-end gap-3 pt-6 pb-2">
        {[45, 70, 55, 85, 60, 75].map((pct, idx) => (
          <div
            key={idx}
            style={{ height: `${pct}%` }}
            className="flex-1 rounded-t bg-slate-200/70 animate-pulse motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}

interface FilterBarSkeletonProps {
  pills?: number;
  controls?: number;
}

export function FilterBarSkeleton({ pills = 5, controls = 2 }: FilterBarSkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className="flex flex-wrap items-center justify-between gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {Array.from({ length: pills }).map((_, idx) => (
          <Skeleton key={idx} className="h-7 w-20 rounded-lg" />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {Array.from({ length: controls }).map((_, idx) => (
          <Skeleton key={idx} className="h-7 w-36 rounded-lg" />
        ))}
        <Skeleton className="h-7 w-20 rounded-lg" />
      </div>
    </div>
  );
}

export function ActionButtonsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-wrap items-center gap-2">
      {Array.from({ length: count }).map((_, idx) => (
        <Skeleton key={idx} className="h-8 w-24 rounded-lg" />
      ))}
    </div>
  );
}

