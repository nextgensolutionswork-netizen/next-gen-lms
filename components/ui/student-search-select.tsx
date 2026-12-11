'use client';

import * as React from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';
import type { Student } from '@/types';

export interface StudentServerFilters {
  course_id?: string;
  batch_id?: string;
  status?: string;
  institute_id?: string;
}

export interface StudentSearchSelectProps {
  label?: string;
  students?: Student[];
  selectedId: string;
  onChange: (studentId: string, student?: Student) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string | null;
  helperText?: string;
  enableServerSearch?: boolean;
  serverFilters?: StudentServerFilters;
  formatMeta?: (student: Student) => string | null;
  pageSize?: number;
}

interface PaginationState {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

interface CachedPage {
  students: Student[];
  pagination?: PaginationState;
}

export function matchesStudentSearch(student: Student, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const fields = [
    student.full_name,
    student.student_code,
    student.id,
    student.student_unique_id,
    student.admission_number,
    student.admission_id,
    student.phone,
    student.alternate_phone,
    student.course_name,
    student.email,
  ];
  return fields.some((value) => value != null && String(value).toLowerCase().includes(q));
}

export function formatStudentPrimaryId(student: Student): string {
  return student.student_code || student.student_unique_id || student.admission_number || student.id;
}

export function StudentSearchSelect({
  label = 'Select Enrolled Student *',
  students = [],
  selectedId,
  onChange,
  placeholder = '-- Select Enrolled Student --',
  searchPlaceholder = 'Search by name, Student ID, LMS ID, Admission ID, phone, or course...',
  disabled = false,
  required = false,
  error,
  helperText,
  enableServerSearch = true,
  serverFilters,
  formatMeta,
  pageSize = 25,
}: StudentSearchSelectProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [debouncedQuery, setDebouncedQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [serverStudents, setServerStudents] = React.useState<Student[] | null>(null);
  const [pagination, setPagination] = React.useState<PaginationState | null>(null);
  const [page, setPage] = React.useState(1);
  const [isLoading, setIsLoading] = React.useState(false);
  const [selectedSnapshot, setSelectedSnapshot] = React.useState<Student | null>(null);

  const listboxId = React.useId();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const cacheRef = React.useRef<Map<string, CachedPage>>(new Map());

  // Debounce search input to prevent unnecessary repeated API calls
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Close dropdown on outside click
  React.useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Focus search input when dropdown opens
  React.useEffect(() => {
    if (isOpen) {
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [isOpen]);

  // Server-side search & pagination when dropdown is open
  React.useEffect(() => {
    if (!isOpen || !enableServerSearch) return;

    const params = new URLSearchParams();
    params.set('lean', 'true');
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    if (debouncedQuery) params.set('search', debouncedQuery);
    if (serverFilters?.course_id) params.set('course_id', serverFilters.course_id);
    if (serverFilters?.batch_id) params.set('batch_id', serverFilters.batch_id);
    if (serverFilters?.status) params.set('status', serverFilters.status);
    if (serverFilters?.institute_id) params.set('institute_id', serverFilters.institute_id);

    const cacheKey = params.toString();
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setServerStudents((prev) =>
        page > 1 && prev
          ? [...prev, ...cached.students.filter((s) => !prev.some((p) => p.id === s.id))]
          : cached.students
      );
      setPagination(cached.pagination || null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setIsLoading(true);

    fetch(`/api/students?${cacheKey}`, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (cancelled || !data?.success || !Array.isArray(data.students)) return;
        const fetched: Student[] = data.students;
        const pag: PaginationState | undefined = data.pagination;
        cacheRef.current.set(cacheKey, { students: fetched, pagination: pag });
        setServerStudents((prev) =>
          page > 1 && prev
            ? [...prev, ...fetched.filter((s) => !prev.some((p) => p.id === s.id))]
            : fetched
        );
        setPagination(pag || null);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          // Fall back silently to local `students` prop when offline/unavailable
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    isOpen,
    enableServerSearch,
    debouncedQuery,
    page,
    pageSize,
    serverFilters?.course_id,
    serverFilters?.batch_id,
    serverFilters?.status,
    serverFilters?.institute_id,
  ]);

  const localFilteredStudents = React.useMemo(() => {
    return students.filter((s) => matchesStudentSearch(s, searchQuery));
  }, [students, searchQuery]);

  const displayedStudents = React.useMemo(() => {
    if (enableServerSearch && serverStudents !== null) {
      // Also apply instant client-side filter while debounced query catches up
      return serverStudents.filter((s) => matchesStudentSearch(s, searchQuery));
    }
    return localFilteredStudents;
  }, [enableServerSearch, serverStudents, localFilteredStudents, searchQuery]);

  const selectedStudent = React.useMemo(() => {
    if (!selectedId) return null;
    const fromLocal = students.find((s) => s.id === selectedId);
    if (fromLocal) return fromLocal;
    const fromServer = serverStudents?.find((s) => s.id === selectedId);
    if (fromServer) return fromServer;
    if (selectedSnapshot?.id === selectedId) return selectedSnapshot;
    return null;
  }, [selectedId, students, serverStudents, selectedSnapshot]);

  const selectStudent = (student: Student) => {
    setSelectedSnapshot(student);
    onChange(student.id, student);
    setIsOpen(false);
    setSearchQuery('');
    setActiveIndex(0);
  };

  const handleClearSelection = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    setSelectedSnapshot(null);
    onChange('', undefined);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (!disabled) setIsOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      return;
    }

    if (displayedStudents.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => {
        const next = Math.min(prev + 1, displayedStudents.length - 1);
        scrollOptionIntoView(next);
        return next;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => {
        const next = Math.max(prev - 1, 0);
        scrollOptionIntoView(next);
        return next;
      });
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
      scrollOptionIntoView(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = displayedStudents.length - 1;
      setActiveIndex(last);
      scrollOptionIntoView(last);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = displayedStudents[activeIndex];
      if (chosen) selectStudent(chosen);
    }
  };

  const scrollOptionIntoView = (index: number) => {
    const listEl = listRef.current;
    if (!listEl) return;
    const optionEl = listEl.children[index] as HTMLElement | undefined;
    if (optionEl && typeof optionEl.scrollIntoView === 'function') {
      optionEl.scrollIntoView({ block: 'nearest' });
    }
  };

  const hasMorePages = Boolean(pagination && page < pagination.totalPages);

  return (
    <div ref={containerRef} className="relative">
      {label && (
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
          {label}
        </label>
      )}

      {/* Hidden native input to preserve HTML5 required form validation */}
      {required && (
        <input
          type="text"
          tabIndex={-1}
          required
          value={selectedId}
          onChange={() => {}}
          aria-hidden="true"
          className="sr-only"
        />
      )}

      <button
        type="button"
        role="combobox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => {
          if (!disabled) {
            setActiveIndex(0);
            setIsOpen((prev) => !prev);
          }
        }}
        onKeyDown={handleKeyDown}
        className={`w-full flex items-center justify-between gap-2 text-left text-xs bg-white border rounded-lg px-3 py-2 transition-colors focus:outline-none focus:ring-1 focus:ring-[#0A6ED1] ${
          error ? 'border-rose-400' : 'border-slate-300'
        } ${disabled ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'text-slate-800 hover:border-slate-400'}`}
      >
        <span className="truncate flex-1">
          {selectedStudent ? (
            <span className="font-medium text-slate-900">
              {selectedStudent.full_name}{' '}
              <span className="text-slate-500 font-normal">
                ({formatStudentPrimaryId(selectedStudent)} · {selectedStudent.course_name || 'SAP Program'})
              </span>
            </span>
          ) : selectedId ? (
            <span className="font-medium text-slate-800">{selectedId}</span>
          ) : (
            <span className="text-slate-400">{placeholder}</span>
          )}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {selectedId && !disabled && !required && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear selected student"
              onClick={handleClearSelection}
              className="p-0.5 text-slate-400 hover:text-rose-600 rounded"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          />
        </span>
      </button>

      {isOpen && !disabled && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border border-slate-300 bg-white shadow-lg overflow-hidden">
          {/* Search box at the top of the dropdown */}
          <div className="p-2 border-b border-slate-200 bg-slate-50">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                aria-label="Search enrolled students"
                className="w-full text-xs bg-white border border-slate-300 rounded-md pl-8 pr-7 py-1.5 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear student search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable results list */}
          <ul
            id={listboxId}
            ref={listRef}
            role="listbox"
            className="max-h-60 overflow-y-auto divide-y divide-slate-100"
          >
            {isLoading && displayedStudents.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0A6ED1]" />
                <span>Searching students...</span>
              </li>
            ) : displayedStudents.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-slate-500">
                No matching students found
              </li>
            ) : (
              displayedStudents.map((s, index) => {
                const isSelected = s.id === selectedId;
                const isActive = index === activeIndex;
                const primaryId = formatStudentPrimaryId(s);
                const extraMeta = formatMeta ? formatMeta(s) : null;
                return (
                  <li
                    key={s.id}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectStudent(s)}
                    className={`px-3 py-2 cursor-pointer flex items-start justify-between gap-2 text-xs transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-blue-900'
                        : isActive
                        ? 'bg-slate-100 text-slate-900'
                        : 'bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 truncate">{s.full_name}</div>
                      <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        <span className="font-mono text-slate-700">{primaryId}</span>
                        {s.student_unique_id && s.student_unique_id !== primaryId && (
                          <span className="font-mono text-slate-500">LMS: {s.student_unique_id}</span>
                        )}
                        <span className="text-slate-500">• {s.course_name || 'SAP Program'}</span>
                      </div>
                      {(s.phone || extraMeta) && (
                        <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                          {s.phone ? `${s.phone}` : ''}
                          {s.phone && extraMeta ? ' · ' : ''}
                          {extraMeta || ''}
                        </div>
                      )}
                    </div>
                    {isSelected && <Check className="h-3.5 w-3.5 text-[#0A6ED1] shrink-0 mt-0.5" />}
                  </li>
                );
              })
            )}
          </ul>

          {hasMorePages && (
            <div className="border-t border-slate-200 bg-slate-50 p-1.5 text-center">
              <button
                type="button"
                disabled={isLoading}
                onClick={(e) => {
                  e.stopPropagation();
                  setPage((p) => p + 1);
                }}
                className="text-[11px] font-semibold text-[#0A6ED1] hover:underline disabled:opacity-50"
              >
                {isLoading
                  ? 'Loading more...'
                  : `Load more students (${displayedStudents.length} of ${pagination?.totalItems})`}
              </button>
            </div>
          )}
        </div>
      )}

      {error && <p className="text-[11px] text-rose-600 font-medium mt-1">{error}</p>}
      {helperText && !error && <p className="text-[10px] text-slate-400 mt-1">{helperText}</p>}
    </div>
  );
}
