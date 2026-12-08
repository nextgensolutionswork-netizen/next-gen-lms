'use client';

import * as React from 'react';
import { Check, Search, X } from 'lucide-react';
import type { Course } from '@/types';

interface CourseMultiSelectProps {
  label?: string;
  courses: Course[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  error?: string | null;
  helperText?: string;
}

export function CourseMultiSelect({
  label = 'Assign Course Scope(s) *',
  courses,
  selectedIds,
  onChange,
  error,
  helperText,
}: CourseMultiSelectProps) {
  const [searchQuery, setSearchQuery] = React.useState('');

  const filteredCourses = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter(
      (c) =>
        c.course_name.toLowerCase().includes(q) ||
        (c.course_code && c.course_code.toLowerCase().includes(q))
    );
  }, [courses, searchQuery]);

  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);
  const courseById = React.useMemo(
    () => new Map(courses.map((c) => [c.id, c])),
    [courses]
  );

  const toggleCourse = (courseId: string) => {
    if (selectedSet.has(courseId)) {
      onChange(selectedIds.filter((id) => id !== courseId));
    } else {
      onChange([...selectedIds, courseId]);
    }
  };

  const handleSelectAll = () => {
    onChange(courses.map((c) => c.id));
  };

  const handleClearAll = () => {
    onChange([]);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
          {label}
        </label>
        <span className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
          {selectedIds.length} selected
        </span>
      </div>

      {/* Selected course tags */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1.5 p-2 rounded-lg border border-slate-200 bg-slate-50/70">
          {selectedIds.map((id) => {
            const c = courseById.get(id);
            const displayLabel = c ? c.course_name : id;
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1 rounded-md bg-white border border-blue-200 px-2 py-0.5 text-[11px] font-medium text-slate-800 shadow-xs"
              >
                <span>{displayLabel}</span>
                <button
                  type="button"
                  onClick={() => toggleCourse(id)}
                  className="text-slate-400 hover:text-rose-600 focus:outline-none"
                  aria-label={`Remove ${displayLabel}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Search + Select All / Clear All controls */}
      <div className="border border-slate-300 rounded-lg bg-white overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-slate-200 bg-slate-50">
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search courses (e.g. FICO, MM, ABAP)..."
              className="w-full text-xs bg-white border border-slate-200 rounded pl-7 pr-2 py-1 text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSelectAll}
              className="text-[11px] font-semibold text-[#0A6ED1] hover:underline px-1.5 py-0.5"
            >
              Select All Courses
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={handleClearAll}
              className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 px-1.5 py-0.5"
            >
              Clear All
            </button>
          </div>
        </div>

        {/* Checkbox list */}
        <div className="max-h-44 overflow-y-auto divide-y divide-slate-100">
          {filteredCourses.length === 0 ? (
            <p className="p-3 text-xs text-slate-500 text-center">No matching courses found.</p>
          ) : (
            filteredCourses.map((c) => {
              const checked = selectedSet.has(c.id);
              return (
                <label
                  key={c.id}
                  className={`flex items-center justify-between px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 ${
                    checked ? 'bg-blue-50/50' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCourse(c.id)}
                      className="rounded border-slate-300 text-[#0A6ED1] focus:ring-[#0A6ED1] h-3.5 w-3.5"
                    />
                    <span className="font-medium text-slate-800 truncate">{c.course_name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 ml-2">
                    {c.course_code && (
                      <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                        {c.course_code}
                      </span>
                    )}
                    {checked && <Check className="h-3.5 w-3.5 text-[#0A6ED1]" />}
                  </div>
                </label>
              );
            })
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="text-[11px] text-rose-600 font-medium">
          {error}
        </p>
      )}
      {helperText && <p className="text-[10px] text-slate-400">{helperText}</p>}
    </div>
  );
}
