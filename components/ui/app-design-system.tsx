'use client';

import * as React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Search, Inbox, AlertCircle, RotateCcw, type LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { TableSkeleton } from '@/components/ui/skeleton';

/**
 * Shared design tokens matching Next-Gen LMS & CRM reference standard.
 */
export const APP_UI_TOKENS = {
  pageContainer: 'space-y-6 w-full min-w-0',
  pageTitle: 'text-2xl font-bold tracking-tight text-slate-900',
  pageSubtitle: 'text-xs md:text-sm text-slate-500 mt-1',
  tableHeaderRow:
    'bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500',
  tableRow: 'hover:bg-slate-50/80 transition-colors',
  selectClass:
    'h-9 w-full sm:w-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1] transition-colors',
} as const;

export function AppPageContainer({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={twMerge(clsx(APP_UI_TOKENS.pageContainer, className))} {...props}>
      {children}
    </div>
  );
}

export interface AppPageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  badge?: React.ReactNode;
  breadcrumb?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function AppPageHeader({
  title,
  description,
  icon: Icon,
  badge,
  breadcrumb,
  actions,
  className,
}: AppPageHeaderProps) {
  return (
    <div
      className={twMerge(
        clsx('flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3', className)
      )}
    >
      <div className="min-w-0">
        {breadcrumb && <div className="mb-1 text-xs text-slate-500">{breadcrumb}</div>}
        <div className="flex flex-wrap items-center gap-2.5">
          {Icon && <Icon className="h-6 w-6 text-[#0A6ED1] shrink-0" />}
          <h1 className={APP_UI_TOKENS.pageTitle}>{title}</h1>
          {badge}
        </div>
        {description && <p className={APP_UI_TOKENS.pageSubtitle}>{description}</p>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export type StatAccent = 'sap' | 'emerald' | 'amber' | 'rose' | 'blue' | 'indigo' | 'slate';

const STAT_BORDER_CLASSES: Record<StatAccent, string> = {
  sap: 'border-l-[#0A6ED1]',
  emerald: 'border-l-emerald-500',
  amber: 'border-l-amber-500',
  rose: 'border-l-rose-500',
  blue: 'border-l-blue-500',
  indigo: 'border-l-indigo-500',
  slate: 'border-l-slate-400',
};

const STAT_VALUE_CLASSES: Record<StatAccent, string> = {
  sap: 'text-slate-900',
  emerald: 'text-emerald-700',
  amber: 'text-amber-700',
  rose: 'text-rose-700',
  blue: 'text-blue-700',
  indigo: 'text-indigo-700',
  slate: 'text-slate-700',
};

export interface AppStatCardProps {
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  accent?: StatAccent;
  icon?: LucideIcon;
  onClick?: () => void;
  active?: boolean;
  className?: string;
}

export function AppStatCard({
  label,
  value,
  sublabel,
  accent = 'sap',
  icon: Icon,
  onClick,
  active = false,
  className,
}: AppStatCardProps) {
  const content = (
    <Card
      className={twMerge(
        clsx(
          'p-3.5 border-l-4 shadow-xs text-left w-full',
          STAT_BORDER_CLASSES[accent],
          onClick && 'cursor-pointer hover:shadow-md transition-all',
          active && 'ring-2 ring-[#0A6ED1]/30',
          className
        )
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
          {label}
        </p>
        {Icon && <Icon className="h-4 w-4 text-slate-400 shrink-0" />}
      </div>
      <p className={twMerge(clsx('text-xl font-bold tabular-nums mt-1', STAT_VALUE_CLASSES[accent]))}>
        {value}
      </p>
      {sublabel && <p className="text-[11px] text-slate-500 mt-0.5 truncate">{sublabel}</p>}
    </Card>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="w-full text-left focus:outline-none">
        {content}
      </button>
    );
  }
  return content;
}

export function AppFilterBar({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <Card className={twMerge(clsx('p-3.5 shadow-xs', className))} {...props}>
      {children}
    </Card>
  );
}

export interface AppSearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  containerClassName?: string;
}

export function AppSearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  className,
  containerClassName,
  ...props
}: AppSearchInputProps) {
  return (
    <div className={twMerge(clsx('relative w-full', containerClassName))}>
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={twMerge(
          clsx(
            'h-9 w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1] transition-colors',
            className
          )
        )}
        {...props}
      />
    </div>
  );
}

export function AppSelect({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={twMerge(clsx(APP_UI_TOKENS.selectClass, className))} {...props}>
      {children}
    </select>
  );
}

export interface AppFormFieldProps {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}

export function AppFormField({
  label,
  required,
  error,
  hint,
  className,
  children,
}: AppFormFieldProps) {
  return (
    <div className={twMerge(clsx('space-y-1', className))}>
      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600">
        {label}
        {required && <span className="text-rose-500 ml-0.5">*</span>}
      </label>
      {children}
      {hint && !error && <p className="text-[11px] text-slate-500">{hint}</p>}
      {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
    </div>
  );
}

export function AppDataTable({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className={twMerge(clsx('overflow-hidden shadow-xs', className))}>
      <div className="overflow-x-auto">{children}</div>
    </Card>
  );
}

const STATUS_VARIANT_MAP: Record<string, NonNullable<BadgeProps['variant']>> = {
  active: 'success',
  approved: 'success',
  cleared: 'success',
  completed: 'success',
  placed: 'success',
  resolved: 'success',
  closed: 'success',
  verified: 'success',
  paid: 'success',
  'in progress': 'info',
  scheduled: 'info',
  assigned: 'warning',
  'waiting for student': 'warning',
  pending: 'warning',
  'follow-up': 'warning',
  medium: 'warning',
  reattempt: 'info',
  inactive: 'secondary',
  low: 'secondary',
  draft: 'secondary',
  open: 'danger',
  reopened: 'danger',
  rejected: 'danger',
  'not cleared': 'danger',
  overdue: 'danger',
  urgent: 'danger',
  high: 'danger',
  absent: 'warning',
};

export function AppStatusBadge({
  status,
  variant,
  className,
}: {
  status: string;
  variant?: BadgeProps['variant'];
  className?: string;
}) {
  const resolvedVariant =
    variant || STATUS_VARIANT_MAP[String(status || '').trim().toLowerCase()] || 'secondary';
  return (
    <Badge variant={resolvedVariant} className={twMerge(clsx('text-[10px]', className))}>
      {status}
    </Badge>
  );
}

export function AppActionButton({
  variant = 'sap',
  size = 'sm',
  className,
  ...props
}: ButtonProps) {
  return <Button variant={variant} size={size} className={twMerge(clsx('gap-1.5', className))} {...props} />;
}

export function AppEmptyState({
  icon: Icon = Inbox,
  title = 'No records found',
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title?: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={twMerge(
        clsx('py-12 px-4 text-center flex flex-col items-center justify-center gap-2', className)
      )}
    >
      <div className="h-10 w-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
        <Icon className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-slate-800">{title}</p>
      {description && <p className="text-xs text-slate-500 max-w-md">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function AppLoadingState({
  rows = 6,
  columns = 6,
  label = 'Loading records...',
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  return (
    <div className="overflow-x-auto" role="status" aria-label={label}>
      <table className="w-full text-left border-collapse">
        <tbody>
          <TableSkeleton rows={rows} columns={columns} />
        </tbody>
      </table>
    </div>
  );
}

export function AppKpiSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-2 lg:grid-cols-4 gap-3"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <Card key={idx} className="p-3.5 border-l-4 border-l-slate-200 animate-pulse space-y-2 shadow-xs">
          <div className="h-3 w-24 bg-slate-200 rounded" />
          <div className="h-6 w-14 bg-slate-200 rounded" />
        </Card>
      ))}
    </div>
  );
}

export function AppErrorState({
  title = 'Unable to load records',
  message = 'A network or server error occurred while loading this page.',
  onRetry,
  className,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <Card className={twMerge(clsx('p-8 text-center border-rose-200 bg-rose-50/40 shadow-xs', className))}>
      <div className="max-w-md mx-auto flex flex-col items-center gap-2.5">
        <div className="h-10 w-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p role="alert" className="text-xs text-rose-700">{message}</p>
        {onRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="mt-1 gap-1.5 border-rose-300 text-rose-700 hover:bg-rose-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </Button>
        )}
      </div>
    </Card>
  );
}

export function ChartSkeleton({ heightClass = 'h-48' }: { heightClass?: string }) {
  return (
    <Card className="p-4 space-y-3 animate-pulse shadow-xs" aria-hidden="true">
      <div className="flex items-center justify-between">
        <div className="h-4 w-40 bg-slate-200 rounded" />
        <div className="h-4 w-16 bg-slate-100 rounded" />
      </div>
      <div className={twMerge(clsx('w-full rounded-lg bg-slate-100 flex items-end gap-2 p-3', heightClass))}>
        {Array.from({ length: 8 }).map((_, idx) => (
          <div
            key={idx}
            className="flex-1 rounded-t bg-slate-200/80"
            style={{ height: `${30 + ((idx * 17) % 60)}%` }}
          />
        ))}
      </div>
    </Card>
  );
}

export function DashboardSkeleton({ kpiCount = 4 }: { kpiCount?: number }) {
  return (
    <div className="space-y-6" role="status" aria-label="Loading dashboard">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 animate-pulse">
        <div className="space-y-2">
          <div className="h-7 w-56 bg-slate-200 rounded-lg" />
          <div className="h-3.5 w-80 max-w-full bg-slate-100 rounded" />
        </div>
        <div className="flex gap-2">
          <div className="h-8 w-28 bg-slate-200 rounded-lg" />
          <div className="h-8 w-24 bg-slate-200 rounded-lg" />
        </div>
      </div>
      <AppKpiSkeleton count={kpiCount} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartSkeleton />
        <ChartSkeleton />
      </div>
    </div>
  );
}

export function TablePageSkeleton({
  kpiCount = 4,
  columns = 6,
  rows = 6,
}: {
  kpiCount?: number;
  columns?: number;
  rows?: number;
}) {
  return (
    <div className="space-y-5" role="status" aria-label="Loading page records">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 animate-pulse">
        <div className="space-y-2">
          <div className="h-7 w-52 bg-slate-200 rounded-lg" />
          <div className="h-3.5 w-72 max-w-full bg-slate-100 rounded" />
        </div>
        <div className="flex gap-2">
          <div className="h-8 w-24 bg-slate-200 rounded-lg" />
          <div className="h-8 w-28 bg-slate-200 rounded-lg" />
        </div>
      </div>
      {kpiCount > 0 && <AppKpiSkeleton count={kpiCount} />}
      <Card className="p-3.5 animate-pulse shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="h-9 bg-slate-100 rounded-lg" />
          <div className="h-9 bg-slate-100 rounded-lg" />
          <div className="h-9 bg-slate-100 rounded-lg" />
        </div>
      </Card>
      <Card className="overflow-hidden shadow-xs">
        <AppLoadingState rows={rows} columns={columns} label="Loading table rows" />
      </Card>
    </div>
  );
}

export function DetailPageSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading record details">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 animate-pulse">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-full bg-slate-200 shrink-0" />
          <div className="space-y-2">
            <div className="h-6 w-52 bg-slate-200 rounded-lg" />
            <div className="h-3.5 w-36 bg-slate-100 rounded" />
          </div>
        </div>
        <div className="flex gap-2">
          <div className="h-8 w-24 bg-slate-200 rounded-lg" />
          <div className="h-8 w-24 bg-slate-200 rounded-lg" />
        </div>
      </div>
      <AppKpiSkeleton count={4} />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2 p-5 space-y-3 animate-pulse shadow-xs">
          <div className="h-4 w-44 bg-slate-200 rounded" />
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="h-8 w-full bg-slate-100 rounded" />
          ))}
        </Card>
        <Card className="p-5 space-y-3 animate-pulse shadow-xs">
          <div className="h-4 w-32 bg-slate-200 rounded" />
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-10 w-full bg-slate-100 rounded" />
          ))}
        </Card>
      </div>
    </div>
  );
}

export function FormPageSkeleton({ fields = 6 }: { fields?: number }) {
  return (
    <div className="space-y-6" role="status" aria-label="Loading form">
      <div className="space-y-2 animate-pulse">
        <div className="h-7 w-48 bg-slate-200 rounded-lg" />
        <div className="h-3.5 w-72 max-w-full bg-slate-100 rounded" />
      </div>
      <Card className="p-6 space-y-4 animate-pulse shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {Array.from({ length: fields }).map((_, idx) => (
            <div key={idx} className="space-y-2">
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-10 w-full bg-slate-100 rounded-lg" />
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <div className="h-9 w-24 bg-slate-200 rounded-lg" />
          <div className="h-9 w-28 bg-slate-200 rounded-lg" />
        </div>
      </Card>
    </div>
  );
}

export { Modal as AppModal, Pagination as AppPagination };
