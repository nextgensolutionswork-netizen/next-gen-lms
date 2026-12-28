'use client';

import * as React from 'react';
import { ChevronDown, Search, Check, X } from 'lucide-react';

export interface CourseFilterOption {
  id: string;
  name: string;
}

export function formatCourseSelectionSummary(
  courses: CourseFilterOption[],
  selectedIds: string[]
): string {
  if (!selectedIds || selectedIds.length === 0) {
    return 'All Courses';
  }
  const byId = new Map(courses.map((c) => [c.id, c.name]));
  const matchedNames = selectedIds.map((id) => byId.get(id) || id);
  if (matchedNames.length === 1) {
    return matchedNames[0];
  }
  if (courses.length > 0 && selectedIds.length === courses.length) {
    return `All Courses (${courses.length})`;
  }
  return `${matchedNames[0]} +${matchedNames.length - 1} more`;
}

interface CourseMultiSelectDropdownProps {
  courses: CourseFilterOption[];
  selectedIds: string[];
  onApply: (nextIds: string[]) => void;
  disabled?: boolean;
  label?: string;
  id?: string;
}

export function CourseMultiSelectDropdown({
  courses,
  selectedIds,
  onApply,
  disabled = false,
  label = 'Course',
  id = 'consultant-course-multi-select',
}: CourseMultiSelectDropdownProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [draftIds, setDraftIds] = React.useState<string[]>(selectedIds);
  const [searchQuery, setSearchQuery] = React.useState('');

  const containerRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  const cancelAndClose = React.useCallback(() => {
    setDraftIds(selectedIds);
    setSearchQuery('');
    setIsOpen(false);
  }, [selectedIds]);

  const toggleOpen = () => {
    if (disabled) return;
    if (isOpen) {
      cancelAndClose();
    } else {
      setDraftIds(selectedIds);
      setSearchQuery('');
      setIsOpen(true);
    }
  };

  // Focus search input when opened
  React.useEffect(() => {
    if (isOpen && courses.length > 5) {
      const t = setTimeout(() => searchInputRef.current?.focus(), 10);
      return () => clearTimeout(t);
    }
  }, [isOpen, courses.length]);

  // Outside click & Escape close without applying uncommitted changes
  React.useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        cancelAndClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelAndClose();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, cancelAndClose]);

  const filteredCourses = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
    );
  }, [courses, searchQuery]);

  const draftSet = React.useMemo(() => new Set(draftIds), [draftIds]);
  const allSelected =
    courses.length > 0 && courses.every((c) => draftSet.has(c.id));

  const toggleCourse = (courseId: string) => {
    setDraftIds((prev) => {
      const set = new Set(prev);
      if (set.has(courseId)) {
        set.delete(courseId);
      } else {
        set.add(courseId);
      }
      return Array.from(set);
    });
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setDraftIds([]);
    } else {
      setDraftIds(courses.map((c) => c.id));
    }
  };

  const handleClear = () => {
    setDraftIds([]);
  };

  const handleApply = () => {
    // Normalize: if all authorized courses are unselected or empty, pass [] (= All Courses)
    const validIdSet = new Set(courses.map((c) => c.id));
    const normalized =
      courses.length > 0
        ? Array.from(new Set(draftIds)).filter((cid) => validIdSet.has(cid))
        : Array.from(new Set(draftIds));
    onApply(normalized);
    setSearchQuery('');
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const summaryText = React.useMemo(
    () => formatCourseSelectionSummary(courses, selectedIds),
    [courses, selectedIds]
  );

  const selectedCount = selectedIds.length;

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={id}
        className="block text-[10px] font-semibold uppercase text-slate-500 mb-1"
      >
        {label}
      </label>

      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={toggleOpen}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={`${id}-panel`}
        title={summaryText}
        className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 flex items-center justify-between gap-2 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/40 focus:border-[#0A6ED1] disabled:opacity-60 transition-colors"
      >
        <span className="truncate text-left flex-1 min-w-0">{summaryText}</span>
        <span className="flex items-center gap-1.5 shrink-0">
          {selectedCount > 0 && (
            <span
              className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#0A6ED1] text-white text-[10px] font-bold leading-none"
              aria-label={`${selectedCount} selected`}
            >
              {selectedCount}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-500 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {isOpen && (
        <div
          id={`${id}-panel`}
          role="dialog"
          aria-label="Filter by courses"
          className="absolute left-0 sm:right-0 sm:left-auto z-50 mt-1.5 w-full min-w-[260px] max-w-[360px] rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden"
        >
          {/* Search input */}
          <div className="p-2 border-b border-slate-100 bg-slate-50/70">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search courses..."
                aria-label="Search courses"
                className="w-full h-7 rounded-md border border-slate-200 bg-white pl-8 pr-7 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1] focus:border-[#0A6ED1]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear course search"
                  className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Options list */}
          <div
            role="listbox"
            aria-multiselectable="true"
            aria-label="Available courses"
            className="max-h-56 overflow-y-auto divide-y divide-slate-100"
          >
            {/* Select All Courses row */}
            {!searchQuery.trim() && courses.length > 0 && (
              <label className="flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-800 cursor-pointer hover:bg-blue-50/50 bg-slate-50/50 select-none">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={handleToggleSelectAll}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#0A6ED1] focus:ring-[#0A6ED1]"
                />
                <span className="flex-1 truncate">Select All Courses</span>
                <span className="text-[10px] font-medium text-slate-500 shrink-0">
                  {courses.length}
                </span>
              </label>
            )}

            {filteredCourses.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-500">
                No matching courses found.
              </div>
            ) : (
              filteredCourses.map((course) => {
                const checked = draftSet.has(course.id);
                return (
                  <label
                    key={course.id}
                    role="option"
                    aria-selected={checked}
                    className={`flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 select-none transition-colors ${
                      checked ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCourse(course.id)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#0A6ED1] focus:ring-[#0A6ED1] shrink-0"
                    />
                    <span
                      className="flex-1 text-slate-800 font-medium break-words leading-snug"
                      title={course.name}
                    >
                      {course.name}
                    </span>
                    {checked && (
                      <Check className="h-3.5 w-3.5 text-[#0A6ED1] shrink-0" />
                    )}
                  </label>
                );
              })
            )}
          </div>

          {/* Footer controls: Clear | Apply */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-slate-100 bg-slate-50">
            <button
              type="button"
              onClick={handleClear}
              className="text-xs font-medium text-slate-600 hover:text-rose-600 px-2 py-1 rounded hover:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-300 transition-colors"
            >
              Clear
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={cancelAndClose}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-200/70 focus:outline-none focus:ring-1 focus:ring-slate-300 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApply}
                className="text-xs font-semibold text-white bg-[#0A6ED1] hover:bg-[#0854A0] px-3 py-1 rounded-md shadow-xs focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/40 transition-colors"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
