'use client';

import * as React from 'react';
import { ChevronDown, Search, X, Check } from 'lucide-react';

export interface SearchableFilterOption {
  value: string;
  label: string;
  subLabel?: string;
}

interface SearchableFilterDropdownProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableFilterOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  ariaLabel?: string;
  className?: string;
}

export function SearchableFilterDropdown({
  value,
  onChange,
  options,
  placeholder = 'All',
  searchPlaceholder = 'Search...',
  emptyText = 'No matches',
  ariaLabel,
  className = '',
}: SearchableFilterDropdownProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const closeDropdown = React.useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  React.useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeDropdown();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDropdown();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [closeDropdown]);

  React.useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const selected = React.useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.subLabel && opt.subLabel.toLowerCase().includes(q))
    );
  }, [options, query]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div
        role="button"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => (open ? closeDropdown() : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (open) closeDropdown();
            else setOpen(true);
          }
        }}
        className={`h-7 w-full min-w-[120px] px-2 rounded border text-[11px] font-normal normal-case tracking-normal flex items-center justify-between gap-1 cursor-pointer select-none transition-colors ${
          value
            ? 'bg-blue-50/70 border-[#0A6ED1]/50 text-slate-900'
            : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
        }`}
      >
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <span className="flex items-center gap-0.5 shrink-0">
          {value && (
            <button
              type="button"
              aria-label={`Clear ${ariaLabel || 'filter'}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
                closeDropdown();
              }}
              className="p-0.5 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </span>
      </div>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-56 rounded-lg border border-slate-200 bg-white shadow-lg overflow-hidden normal-case tracking-normal font-normal">
          <div className="p-1.5 border-b border-slate-100 bg-slate-50">
            <div className="relative">
              <Search className="absolute left-2 top-1.5 h-3 w-3 text-slate-400" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full h-6 pl-6 pr-2 text-[11px] bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              />
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto py-1">
            <button
              type="button"
              onClick={() => {
                onChange('');
                closeDropdown();
              }}
              className={`w-full px-2.5 py-1.5 text-left text-[11px] flex items-center justify-between hover:bg-slate-50 ${
                !value ? 'bg-blue-50/60 text-[#0A6ED1] font-semibold' : 'text-slate-700'
              }`}
            >
              <span>{placeholder}</span>
              {!value && <Check className="h-3 w-3 text-[#0A6ED1]" />}
            </button>

            {filtered.length === 0 ? (
              <div className="px-2.5 py-3 text-[11px] text-slate-400 text-center">
                {emptyText}
              </div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      closeDropdown();
                    }}
                    className={`w-full px-2.5 py-1.5 text-left text-[11px] flex items-center justify-between gap-2 hover:bg-slate-50 ${
                      isSelected ? 'bg-blue-50/60 text-[#0A6ED1] font-semibold' : 'text-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{opt.label}</div>
                      {opt.subLabel && (
                        <div className="text-[10px] text-slate-400 truncate">{opt.subLabel}</div>
                      )}
                    </div>
                    {isSelected && <Check className="h-3 w-3 text-[#0A6ED1] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
