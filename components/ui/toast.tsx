'use client';

import * as React from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends Required<Pick<ToastOptions, 'title' | 'variant'>> {
  id: string;
  description?: string;
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const NOOP_TOAST: ToastContextValue = {
  showToast: () => {},
  success: () => {},
  error: () => {},
  warning: () => {},
  info: () => {},
};

const ToastContext = React.createContext<ToastContextValue>(NOOP_TOAST);

const VARIANT_STYLES: Record<
  ToastVariant,
  { container: string; icon: React.ReactNode; title: string; desc: string }
> = {
  success: {
    container: 'bg-emerald-50/95 border-emerald-200 shadow-lg shadow-emerald-900/5',
    icon: <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />,
    title: 'text-emerald-900',
    desc: 'text-emerald-700',
  },
  error: {
    container: 'bg-rose-50/95 border-rose-200 shadow-lg shadow-rose-900/5',
    icon: <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />,
    title: 'text-rose-900',
    desc: 'text-rose-700',
  },
  warning: {
    container: 'bg-amber-50/95 border-amber-200 shadow-lg shadow-amber-900/5',
    icon: <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />,
    title: 'text-amber-900',
    desc: 'text-amber-700',
  },
  info: {
    container: 'bg-sky-50/95 border-sky-200 shadow-lg shadow-sky-900/5',
    icon: <Info className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />,
    title: 'text-sky-900',
    desc: 'text-sky-700',
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const timersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = React.useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t) {
      clearTimeout(t);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = React.useCallback(
    ({ title, description, variant = 'info', durationMs }: ToastOptions) => {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const defaultDuration = variant === 'error' ? 6000 : 4000;
      const ttl = durationMs ?? defaultDuration;

      setToasts((prev) => [...prev.slice(-3), { id, title, description, variant }]);

      if (ttl > 0) {
        const timer = setTimeout(() => {
          dismiss(id);
        }, ttl);
        timersRef.current.set(id, timer);
      }
    },
    [dismiss]
  );

  React.useEffect(() => {
    const map = timersRef.current;
    return () => {
      map.forEach((timer) => clearTimeout(timer));
      map.clear();
    };
  }, []);

  const value = React.useMemo<ToastContextValue>(
    () => ({
      showToast,
      success: (title, description) => showToast({ title, description, variant: 'success' }),
      error: (title, description) => showToast({ title, description, variant: 'error' }),
      warning: (title, description) => showToast({ title, description, variant: 'warning' }),
      info: (title, description) => showToast({ title, description, variant: 'info' }),
    }),
    [showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-4 right-4 z-[100] flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
        >
          {toasts.map((item) => {
            const style = VARIANT_STYLES[item.variant];
            return (
              <div
                key={item.id}
                role="status"
                className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 backdrop-blur-sm transition-all animate-in fade-in slide-in-from-top-2 ${style.container}`}
              >
                {style.icon}
                <div className="flex-1 min-w-0">
                  <p className={`text-xs font-semibold leading-snug ${style.title}`}>{item.title}</p>
                  {item.description && (
                    <p className={`text-[11px] mt-0.5 leading-snug break-words ${style.desc}`}>
                      {item.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="Dismiss notification"
                  className="text-slate-400 hover:text-slate-600 p-0.5 rounded shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return React.useContext(ToastContext);
}
