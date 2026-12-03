'use client';

import * as React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const DEFAULT_PAGE_SIZE = 10;
export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
} {
  const safeSize = Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), totalPages);
  const startIndex = (safePage - 1) * safeSize;
  const endIndex = Math.min(startIndex + safeSize, totalItems);
  return {
    items: items.slice(startIndex, endIndex),
    page: safePage,
    pageSize: safeSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  };
}

export function getPaginationPages(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) {
    pages.push('ellipsis');
  }

  for (let p = left; p <= right; p++) {
    pages.push(p);
  }

  if (right < totalPages - 1) {
    pages.push('ellipsis');
  }

  pages.push(totalPages);
  return pages;
}

export interface PaginationProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  itemLabel?: string;
  className?: string;
}

export function Pagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  itemLabel = 'records',
  className = '',
}: PaginationProps) {
  const safeSize = Math.max(1, pageSize || DEFAULT_PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startRecord = totalItems === 0 ? 0 : (safePage - 1) * safeSize + 1;
  const endRecord = totalItems === 0 ? 0 : Math.min(safePage * safeSize, totalItems);
  const pages = React.useMemo(() => getPaginationPages(safePage, totalPages), [safePage, totalPages]);

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 bg-slate-50/70 text-xs text-slate-600 ${className}`}
      data-testid="pagination-bar"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span>
          Showing{' '}
          <strong className="text-slate-900">
            {startRecord}–{endRecord}
          </strong>{' '}
          of <strong className="text-slate-900">{totalItems}</strong> {itemLabel}
        </span>

        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <span>Rows:</span>
            <select
              aria-label="Records per page"
              value={safeSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="bg-white border border-slate-200 rounded-md px-2 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(1)}
          disabled={safePage <= 1}
          aria-label="First page"
          className="h-7 px-2 text-xs bg-white"
        >
          <ChevronsLeft className="w-3.5 h-3.5" />
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          disabled={safePage <= 1}
          aria-label="Previous page"
          className="h-7 px-2 text-xs bg-white"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </Button>

        <div className="flex flex-wrap items-center gap-1 mx-0.5">
          {pages.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span key={`ellipsis-${idx}`} className="px-1.5 text-slate-400 select-none">
                ...
              </span>
            ) : (
              <Button
                key={entry}
                type="button"
                variant={entry === safePage ? 'sap' : 'outline'}
                size="sm"
                onClick={() => onPageChange(entry)}
                aria-label={`Page ${entry}`}
                aria-current={entry === safePage ? 'page' : undefined}
                className={`h-7 min-w-7 px-2 text-xs ${
                  entry === safePage ? 'font-bold' : 'bg-white text-slate-700'
                }`}
              >
                {entry}
              </Button>
            )
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
          disabled={safePage >= totalPages}
          aria-label="Next page"
          className="h-7 px-2 text-xs bg-white"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onPageChange(totalPages)}
          disabled={safePage >= totalPages}
          aria-label="Last page"
          className="h-7 px-2 text-xs bg-white"
        >
          <ChevronsRight className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}
