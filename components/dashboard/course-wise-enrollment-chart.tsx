'use client';

import * as React from 'react';
import type { CourseCategoryBucket } from '@/lib/services/dashboard-enhancements-service';

const CATEGORY_COLORS = [
  '#0A6ED1',
  '#10B981',
  '#6366F1',
  '#F59E0B',
  '#06B6D4',
  '#8B5CF6',
  '#64748B',
];

function getShortCategoryLabel(category: string): string {
  switch (category) {
    case 'SAP FICO Personal Training':
      return 'FICO PT';
    case 'SAP FICO Normal Training':
      return 'FICO NT';
    case 'SAP MM Personal Training':
      return 'MM PT';
    case 'SAP ABAP Normal Training':
      return 'ABAP NT';
    case 'FICO Direct Placement':
      return 'FICO DP';
    case 'FICO Training to Placement':
      return 'FICO T2P';
    default:
      return 'Other';
  }
}

interface CourseWiseEnrollmentChartProps {
  buckets: CourseCategoryBucket[];
  onSelectBucket: (bucket: CourseCategoryBucket) => void;
}

export function CourseWiseEnrollmentChart({
  buckets,
  onSelectBucket,
}: CourseWiseEnrollmentChartProps) {
  const [hoveredCategory, setHoveredCategory] = React.useState<string | null>(null);

  const totalCount = buckets.reduce((sum, b) => sum + b.count, 0);
  const maxCount = Math.max(...buckets.map((b) => b.count), 1);
  const midTick = Math.ceil(maxCount / 2);

  if (!buckets || buckets.length === 0) {
    return (
      <div className="p-8 text-center text-xs text-slate-400">
        No enrollment records found for the current month.
      </div>
    );
  }

  const hoveredBucket = buckets.find((b) => b.category === hoveredCategory) || null;

  return (
    <div className="space-y-4">
      {/* Interactive Summary Bar */}
      <div className="min-h-[28px] flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-100 text-xs">
        {hoveredBucket ? (
          <>
            <span className="font-semibold text-slate-800 truncate">{hoveredBucket.category}</span>
            <span className="font-bold text-[#0A6ED1] shrink-0 tabular-nums">
              {hoveredBucket.count} enrolled (
              {totalCount > 0 ? Math.round((hoveredBucket.count / totalCount) * 100) : 0}%) · Click to view →
            </span>
          </>
        ) : (
          <>
            <span className="text-slate-500">Current Month Enrollments Across Categories</span>
            <span className="font-bold text-slate-900 tabular-nums">{totalCount} total enrolled</span>
          </>
        )}
      </div>

      {/* Vertical Column Chart */}
      <div className="relative pl-8 pt-5 pb-1">
        <div className="absolute left-0 right-0 top-5 bottom-8 flex flex-col justify-between pointer-events-none">
          {[maxCount, midTick, 0].map((tick, i) => (
            <div key={i} className="flex items-center w-full">
              <span className="w-7 text-right pr-2 text-[10px] text-slate-400 tabular-nums">
                {tick}
              </span>
              <div className="flex-1 border-t border-dashed border-slate-200" />
            </div>
          ))}
        </div>

        <div
          className="relative z-10 grid gap-3 items-end h-48"
          style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}
        >
          {buckets.map((bucket, idx) => {
            const heightPct =
              bucket.count > 0 ? Math.max(8, Math.round((bucket.count / maxCount) * 100)) : 2;
            const color = CATEGORY_COLORS[idx % CATEGORY_COLORS.length];
            const isHovered = hoveredCategory === bucket.category;

            return (
              <button
                key={bucket.category}
                type="button"
                onClick={() => onSelectBucket(bucket)}
                onMouseEnter={() => setHoveredCategory(bucket.category)}
                onMouseLeave={() => setHoveredCategory(null)}
                title={`${bucket.category}: ${bucket.count} enrolled`}
                className="flex flex-col items-center justify-end h-full group focus:outline-none"
              >
                <span
                  className={`text-xs font-bold tabular-nums mb-1 transition-colors ${
                    isHovered ? 'text-[#0A6ED1]' : 'text-slate-700'
                  }`}
                >
                  {bucket.count}
                </span>
                <div className="w-full flex-1 flex items-end justify-center px-1">
                  <div
                    className={`w-full max-w-[44px] rounded-t-md transition-all duration-200 ${
                      isHovered ? 'opacity-100 shadow-sm scale-x-105' : 'opacity-90'
                    }`}
                    style={{
                      height: `${heightPct}%`,
                      backgroundColor: bucket.count > 0 ? color : '#E2E8F0',
                    }}
                  />
                </div>
                <span
                  className={`mt-2 text-[11px] font-semibold truncate max-w-full leading-tight ${
                    isHovered ? 'text-[#0A6ED1]' : 'text-slate-600'
                  }`}
                >
                  {getShortCategoryLabel(bucket.category)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Clickable Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600">
        {buckets.map((bucket, idx) => {
          const share = totalCount > 0 ? Math.round((bucket.count / totalCount) * 100) : 0;
          return (
            <button
              key={bucket.category}
              type="button"
              onClick={() => onSelectBucket(bucket)}
              onMouseEnter={() => setHoveredCategory(bucket.category)}
              onMouseLeave={() => setHoveredCategory(null)}
              className="flex items-center gap-1.5 hover:text-[#0A6ED1] transition-colors"
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: CATEGORY_COLORS[idx % CATEGORY_COLORS.length] }}
              />
              <span>{bucket.category}</span>
              <strong className="text-slate-800 tabular-nums">
                ({bucket.count} · {share}%)
              </strong>
            </button>
          );
        })}
      </div>
    </div>
  );
}

