'use client';

import * as React from 'react';
import { formatINR } from '@/lib/utils/formatters';

export interface CourseReconciliationRow {
  id: string;
  name: string;
  transactions: number;
  amount: number;
  students: number;
  outstanding?: number;
}

const BAR_COLORS = [
  '#0A6ED1',
  '#10B981',
  '#6366F1',
  '#F59E0B',
  '#06B6D4',
  '#8B5CF6',
  '#EC4899',
];

function getShortCourseLabel(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('fico') && n.includes('personal')) return 'FICO PT';
  if (n.includes('fico') && n.includes('normal')) return 'FICO NT';
  if (n.includes('mm') && n.includes('personal')) return 'MM PT';
  if (n.includes('abap') && n.includes('normal')) return 'ABAP NT';
  if (n.includes('direct placement')) return 'FICO DP';
  if (n.includes('training to placement')) return 'FICO T2P';
  if (n.includes('unassigned')) return 'Other';
  return name.slice(0, 10);
}

interface CourseReconciliationChartProps {
  rows: CourseReconciliationRow[];
  isSalesRole: boolean;
  onSelectCourse: (courseId: string) => void;
}

export function CourseReconciliationChart({
  rows,
  isSalesRole,
  onSelectCourse,
}: CourseReconciliationChartProps) {
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);

  const totalStudents = rows.reduce((sum, r) => sum + r.students, 0);
  const maxStudents = Math.max(...rows.map((r) => r.students), 1);
  const midTick = Math.ceil(maxStudents / 2);
  const totalAmount = rows.reduce((sum, r) => sum + r.amount, 0);
  const totalTxns = rows.reduce((sum, r) => sum + r.transactions, 0);

  if (!rows || rows.length === 0) {
    return (
      <div className="p-8 text-center text-xs text-slate-400">
        No course enrollment records found for this period.
      </div>
    );
  }

  const hoveredRow = rows.find((r) => r.id === hoveredId) || null;

  return (
    <div className="space-y-4">
      {/* Hover summary pill */}
      <div className="min-h-[28px] flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100 text-xs">
        {hoveredRow ? (
          <>
            <span className="font-semibold text-slate-800 truncate">{hoveredRow.name}</span>
            <span className="font-bold text-[#0A6ED1] shrink-0 tabular-nums">
              {hoveredRow.students} enrolled (
              {totalStudents > 0 ? Math.round((hoveredRow.students / totalStudents) * 100) : 0}%)
              {!isSalesRole ? ` · ${formatINR(hoveredRow.amount)}` : ''}
            </span>
          </>
        ) : (
          <>
            <span className="text-slate-500">All Courses Total</span>
            <span className="font-bold text-slate-900 tabular-nums">
              {totalStudents} enrolled
              {!isSalesRole ? ` · ${formatINR(totalAmount)} (${totalTxns} txns)` : ''}
            </span>
          </>
        )}
      </div>

      {/* Vertical Bar Chart */}
      <div className="relative pl-7 pt-5 pb-1">
        {/* Y-Axis Gridlines */}
        <div className="absolute left-0 right-0 top-5 bottom-8 flex flex-col justify-between pointer-events-none">
          {[maxStudents, midTick, 0].map((tick, i) => (
            <div key={i} className="flex items-center w-full">
              <span className="w-6 text-right pr-1.5 text-[10px] text-slate-400 tabular-nums">
                {tick}
              </span>
              <div className="flex-1 border-t border-dashed border-slate-200" />
            </div>
          ))}
        </div>

        {/* Columns */}
        <div className="relative z-10 grid gap-2 items-end h-44" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
          {rows.map((row, idx) => {
            const heightPct =
              row.students > 0 ? Math.max(8, Math.round((row.students / maxStudents) * 100)) : 2;
            const barColor = BAR_COLORS[idx % BAR_COLORS.length];
            const isHovered = hoveredId === row.id;

            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onSelectCourse(row.id)}
                onMouseEnter={() => setHoveredId(row.id)}
                onMouseLeave={() => setHoveredId(null)}
                title={`${row.name}: ${row.students} enrolled`}
                className="flex flex-col items-center justify-end h-full group focus:outline-none"
              >
                <span
                  className={`text-[11px] font-bold tabular-nums mb-1 transition-colors ${
                    isHovered ? 'text-[#0A6ED1]' : 'text-slate-700'
                  }`}
                >
                  {row.students}
                </span>
                <div className="w-full flex-1 flex items-end justify-center px-1">
                  <div
                    className={`w-full max-w-[34px] rounded-t-md transition-all duration-200 ${
                      isHovered ? 'opacity-100 shadow-sm scale-x-105' : 'opacity-90'
                    }`}
                    style={{
                      height: `${heightPct}%`,
                      backgroundColor: row.students > 0 ? barColor : '#E2E8F0',
                    }}
                  />
                </div>
                <span
                  className={`mt-2 text-[10px] font-semibold truncate max-w-full leading-tight ${
                    isHovered ? 'text-[#0A6ED1]' : 'text-slate-600'
                  }`}
                >
                  {getShortCourseLabel(row.name)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Compact Color Legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1.5 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
        {rows.map((row, idx) => (
          <button
            key={row.id}
            type="button"
            onClick={() => onSelectCourse(row.id)}
            onMouseEnter={() => setHoveredId(row.id)}
            onMouseLeave={() => setHoveredId(null)}
            className="flex items-center gap-1.5 hover:text-[#0A6ED1] transition-colors"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: BAR_COLORS[idx % BAR_COLORS.length] }}
            />
            <span className="truncate max-w-[165px]">{row.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
