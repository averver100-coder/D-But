import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;

  const containerStyle =
    toast.type === 'success'
      ? 'border-slate-200 bg-slate-900 text-white'
      : toast.type === 'info'
      ? 'border-amber-400/40 bg-slate-900 text-amber-100'
      : 'border-red-200 bg-red-600 text-white';

  return (
    <div className="fixed right-4 bottom-20 z-50 sm:right-6 sm:bottom-20">
      <div
        role="status"
        className={`flex max-w-sm items-center gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium shadow-lg ${containerStyle}`}
      >
        {toast.type === 'success' ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
        ) : toast.type === 'info' ? (
          <Info className="h-4 w-4 shrink-0 text-amber-400" />
        ) : (
          <AlertCircle className="h-4 w-4 shrink-0 text-red-100" />
        )}
        <span className="leading-snug">{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="알림 닫기"
          className="ml-1 rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
