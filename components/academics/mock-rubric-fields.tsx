'use client';

import * as React from 'react';
import type { MockInterviewRubricScores } from '@/types';

export const DEFAULT_RUBRIC_SCORES: MockInterviewRubricScores = {
  communication: '',
  business_process: '',
  configuration: '',
  master_data: '',
  transaction_data: '',
  t_codes: '',
  entries: '',
  tables: '',
};

export const RUBRIC_FIELDS: Array<{ key: keyof MockInterviewRubricScores; label: string }> = [
  { key: 'communication', label: 'Communication' },
  { key: 'business_process', label: 'Business Process' },
  { key: 'configuration', label: 'Configuration' },
  { key: 'master_data', label: 'Master Data' },
  { key: 'transaction_data', label: 'Transaction Data' },
  { key: 't_codes', label: 'T Codes' },
  { key: 'entries', label: 'Entries' },
  { key: 'tables', label: 'Tables' },
];

export function isRubricComplete(rubric: MockInterviewRubricScores): boolean {
  return RUBRIC_FIELDS.every((f) => {
    const val = rubric[f.key];
    if (val === '' || val === undefined || val === null) return false;
    const num = Number(val);
    return !Number.isNaN(num) && num >= 0 && num <= 5;
  });
}

interface MockRubricFieldsProps {
  rubric: MockInterviewRubricScores;
  onChange: (next: MockInterviewRubricScores) => void;
}

export function MockRubricFields({
  rubric,
  onChange,
}: MockRubricFieldsProps) {
  const total = RUBRIC_FIELDS.reduce((sum, f) => {
    const val = rubric[f.key];
    return sum + (val === '' || val === undefined || val === null ? 0 : Number(val) || 0);
  }, 0);
  const pct = Math.round((total / 40) * 100);

  return (
    <div className="space-y-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
          8-Parameter Evaluation Rubric (0–5 each) *
        </span>
        <div className="flex items-center gap-2 text-xs">
          <span className="font-bold text-slate-900 bg-white border border-slate-200 px-2 py-0.5 rounded">
            Total: {total} / 40 ({pct}%)
          </span>
          {pct < 50 && (
            <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
              &lt; 50% · Remock after 3 days
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {RUBRIC_FIELDS.map((f) => (
          <div key={f.key}>
            <label className="block text-[10px] font-semibold text-slate-600 mb-0.5 truncate">
              {f.label} (5) <span className="text-rose-500">*</span>
            </label>
            <input
              type="number"
              min={0}
              max={5}
              step={0.5}
              required
              placeholder="0–5"
              value={rubric[f.key] ?? ''}
              onChange={(e) => {
                const rawStr = e.target.value;
                if (rawStr === '') {
                  onChange({ ...rubric, [f.key]: '' });
                  return;
                }
                const raw = Number(rawStr);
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
