'use client';

import * as React from 'react';
import { Search } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { matchesPhoneSearch } from '@/lib/utils/phone-validation';

export interface DrilldownColumn<T = any> {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  render: (row: T) => React.ReactNode;
}

export interface DrilldownConfig<T = any> {
  title: string;
  subtitle?: string;
  rows: T[];
  columns: DrilldownColumn<T>[];
  searchPlaceholder?: string;
  getSearchText?: (row: T) => string;
  emptyMessage?: string;
}

interface DashboardDrilldownModalProps {
  config: DrilldownConfig | null;
  onClose: () => void;
}

export function DashboardDrilldownModal({ config, onClose }: DashboardDrilldownModalProps) {
  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    setQuery('');
  }, [config]);

  const filteredRows = React.useMemo(() => {
    if (!config) return [];
    const q = query.trim().toLowerCase();
    if (!q) return config.rows;
    return config.rows.filter((row) => {
      if (config.getSearchText) {
        if (config.getSearchText(row).toLowerCase().includes(q)) return true;
        return matchesPhoneSearch(row?.phone, query) || matchesPhoneSearch(row?.alternate_phone, query);
      }
      if (JSON.stringify(row).toLowerCase().includes(q)) return true;
      return matchesPhoneSearch(row?.phone, query) || matchesPhoneSearch(row?.alternate_phone, query);
    });
  }, [config, query]);

  return (
    <Modal
      isOpen={Boolean(config)}
      onClose={onClose}
      title={config?.title || 'Details'}
      description={config?.subtitle}
      maxWidth="4xl"
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-xs text-slate-500">
            Showing {filteredRows.length} of {config?.rows.length || 0} record(s)
          </span>
          <Button type="button" variant="outline" size="sm" onClick={onClose} className="text-xs">
            Close
          </Button>
        </div>
      }
    >
      {config && (
        <div className="space-y-3">
          {config.rows.length > 0 && (
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={config.searchPlaceholder || 'Search records...'}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              />
            </div>
          )}

          {filteredRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
              {config.emptyMessage || 'No matching records found.'}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[60vh] border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200 font-semibold sticky top-0">
                  <tr>
                    {config.columns.map((col) => (
                      <th
                        key={col.key}
                        className={`px-3 py-2.5 whitespace-nowrap ${
                          col.align === 'right'
                            ? 'text-right'
                            : col.align === 'center'
                              ? 'text-center'
                              : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {filteredRows.map((row, idx) => (
                    <tr key={(row as any)?.id || (row as any)?.admission_id || (row as any)?.student_id || idx} className="hover:bg-slate-50">
                      {config.columns.map((col) => (
                        <td
                          key={col.key}
                          className={`px-3 py-2.5 ${
                            col.align === 'right'
                              ? 'text-right'
                              : col.align === 'center'
                                ? 'text-center'
                                : 'text-left'
                          }`}
                        >
                          {col.render(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

