'use client';

import * as React from 'react';
import { Input } from '@/components/ui/input';
import type { MockInterviewRubricScores } from '@/types';

export const DEFAULT_RUBRIC_SCORES: MockInterviewRubricScores = {
  communication: 0,
  subject: 0,
  configuration: 0,
  master_data: 0,
  transaction: 0,
  reports: 0,
  business_process: 0,
  realtime_scenario: 0,
  accounting_entry: 0,
  confidence_level: 0,
};

const RUBRIC_FIELDS: Array<{ key: keyof MockInterviewRubricScores; label: string }> = [
  { key: 'communication', label: 'Communication' },
  { key: 'subject', label: 'Subject' },
  { key: 'configuration', label: 'Configuration' },
  { key: 'master_data', label: 'Master Data' },
  { key: 'transaction', label: 'Transaction' },
  { key: 'reports', label: 'Reports' },
  { key: 'business_process', label: 'Business Process' },
  { key: 'realtime_scenario', label: 'Real-time Scenario' },
  { key: 'accounting_entry', label: 'Accounting Entry' },
  { key: 'confidence_level', label: 'Confidence Level' },
];

interface MockRubricFieldsProps {
  topics: string;
  onTopicsChange: (val: string) => void;
  rubric: MockInterviewRubricScores;
  onChange: (next: MockInterviewRubricScores) => void;
}

export function MockRubricFields({
  topics,
  onTopicsChange,
  rubric,
  onChange,
}: MockRubricFieldsProps) {
  const total = RUBRIC_FIELDS.reduce((sum, f) => sum + (Number(rubric[f.key]) || 0), 0);
  const pct = Math.round((total / 50) * 100);

  return (
    <div className="space-y-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
          10-Parameter Evaluation Rubric (0–5 each)
        </span>
        <div className="flex items-center gap-2 text-xs">
          <span className="font-bold text-slate-900 bg-white border border-slate-200 px-2 py-0.5 rounded">
            Total: {total} / 50 ({pct}%)
          </span>
          {pct < 50 && (
            <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
              &lt; 50% · Remock after 3 days
            </span>
          )}
        </div>
      </div>

      <Input
        label="Topics Covered"
        placeholder="e.g. GL, AP, Enterprise Structure..."
        value={topics}
        onChange={(e) => onTopicsChange(e.target.value)}
        className="text-xs bg-white"
      />

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {RUBRIC_FIELDS.map((f) => (
          <div key={f.key}>
            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5 truncate">
              {f.label} (5)
            </label>
            <input
              type="number"
              min={0}
              max={5}
              step={0.5}
              value={rubric[f.key]}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const clamped = Number.isNaN(raw) ? 0 : Math.min(5, Math.max(0, raw));
                onChange({ ...rubric, [f.key]: clamped });
              }}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-slate-800"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

