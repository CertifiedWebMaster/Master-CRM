import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="omni-confirm-title"
    >
      <div className="omni-surface-3d w-full max-w-md rounded-2xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                destructive
                  ? 'border-red-500/40 bg-red-500/10 text-red-400'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-[#00e887]'
              }`}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h3 id="omni-confirm-title" className="text-lg font-semibold text-[#eefbf4]">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1.5 text-[#98b4a6] hover:bg-white/5 hover:text-white cursor-pointer"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[#98b4a6] whitespace-pre-wrap">{description}</p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="omni-btn-secondary rounded-xl px-4 py-2 text-sm whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`rounded-xl px-5 py-2 text-sm font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 transition-transform active:translate-y-0.5 ${
              destructive
                ? 'bg-red-600 text-white border border-red-400/50 hover:bg-red-500'
                : 'omni-btn-primary'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
