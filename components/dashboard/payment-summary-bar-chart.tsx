'use client';

import * as React from 'react';
import { formatINR } from '@/lib/utils/formatters';

export interface PaymentChartMetric {
  key: 'collection' | 'month_outstanding' | 'total_outstanding';
  label: string;
  amount: number;
  subLabel: string;
  barColor: string;
  bgClass: string;
}

interface PaymentSummaryBarChartProps {
  metrics: PaymentChartMetric[];
  onSelectMetric: (key: PaymentChartMetric['key']) => void;
}

export function PaymentSummaryBarChart({ metrics, onSelectMetric }: PaymentSummaryBarChartProps) {
  const maxAmount = Math.max(...metrics.map((m) => m.amount), 1);

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {metrics.map((item) => {
          const widthPct = item.amount > 0 ? Math.max(4, Math.round((item.amount / maxAmount) * 100)) : 0;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectMetric(item.key)}
              className="w-full text-left group p-2.5 rounded-xl border border-slate-100 hover:border-slate-300 hover:bg-slate-50/70 transition-all"
            >
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-semibold text-slate-700 group-hover:text-slate-900">
                  {item.label}
                </span>
                <span className="font-bold text-slate-900 tabular-nums">{formatINR(item.amount)}</span>
              </div>
              <div className="w-full h-3.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${widthPct}%`, backgroundColor: item.barColor }}
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">{item.subLabel}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}

