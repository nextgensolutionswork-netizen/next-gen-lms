'use client';

import * as React from 'react';
import type { ModuleEnrollmentSlice } from '@/lib/services/dashboard-enhancements-service';

const SLICE_COLORS = [
  '#0A6ED1',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
  '#6366F1',
  '#64748B',
];

interface ModuleEnrollmentPieChartProps {
  slices: ModuleEnrollmentSlice[];
  totalEnrollments: number;
  onSelectSlice: (slice: ModuleEnrollmentSlice) => void;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArcSlice(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y} Z`;
}

export function ModuleEnrollmentPieChart({
  slices,
  totalEnrollments,
  onSelectSlice,
}: ModuleEnrollmentPieChartProps) {
  const [hoveredModule, setHoveredModule] = React.useState<string | null>(null);

  if (!slices || slices.length === 0 || totalEnrollments === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
        No enrollment records available for module distribution.
      </div>
    );
  }

  const computedSlices = slices.reduce<Array<typeof slices[number] & { color: string; startAngle: number; endAngle: number }>>((acc, slice, idx) => {
    const sweep = (slice.count / totalEnrollments) * 360;
    const startAngle = acc.length > 0 ? acc[acc.length - 1].endAngle : 0;
    const endAngle = startAngle + sweep;
    acc.push({
      ...slice,
      color: SLICE_COLORS[idx % SLICE_COLORS.length],
      startAngle,
      endAngle,
    });
    return acc;
  }, []);

  const hoveredSlice = computedSlices.find((s) => s.module === hoveredModule) || null;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative w-48 h-48 shrink-0">
        <svg viewBox="0 0 200 200" className="w-full h-full overflow-visible" role="img" aria-label="Module-Wise Enrollment Pie Chart">
          {computedSlices.length === 1 ? (
            <circle
              cx={100}
              cy={100}
              r={84}
              fill={computedSlices[0].color}
              className="cursor-pointer transition-opacity hover:opacity-90"
              onClick={() => onSelectSlice(computedSlices[0])}
              onMouseEnter={() => setHoveredModule(computedSlices[0].module)}
              onMouseLeave={() => setHoveredModule(null)}
            />
          ) : (
            computedSlices.map((s) => (
              <path
                key={s.module}
                d={describeArcSlice(100, 100, hoveredModule === s.module ? 88 : 84, s.startAngle, s.endAngle)}
                fill={s.color}
                stroke="#ffffff"
                strokeWidth={2}
                className="cursor-pointer transition-all duration-150"
                onClick={() => onSelectSlice(s)}
                onMouseEnter={() => setHoveredModule(s.module)}
                onMouseLeave={() => setHoveredModule(null)}
              />
            ))
          )}
          <circle cx={100} cy={100} r={44} fill="#ffffff" className="pointer-events-none" />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-2">
          <span className="text-lg font-bold text-slate-900">
            {hoveredSlice ? hoveredSlice.count : totalEnrollments}
          </span>
          <span className="text-[10px] font-medium text-slate-500 truncate max-w-[78px]">
            {hoveredSlice ? `${hoveredSlice.percentage}%` : 'Total'}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-1.5">
        {computedSlices.map((s) => (
          <button
            key={s.module}
            type="button"
            onClick={() => onSelectSlice(s)}
            onMouseEnter={() => setHoveredModule(s.module)}
            onMouseLeave={() => setHoveredModule(null)}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
              hoveredModule === s.module
                ? 'bg-slate-50 border-slate-300'
                : 'bg-white border-slate-100 hover:bg-slate-50'
            }`}
          >
            <span className="flex items-center gap-2 font-medium text-slate-800 truncate">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span className="truncate">{s.module}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0 text-slate-600">
              <strong className="text-slate-900">{s.count}</strong>
              <span className="text-[11px] text-slate-500 w-12 text-right">({s.percentage}%)</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

