import { createContext, useCallback, useContext, useState } from 'react';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import { Button, Modal, Field, Textarea } from './ui';

const FeedbackContext = createContext(null);

/** Toasts and confirmation dialogs, available anywhere through useFeedback(). */
export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const toast = useCallback((message, tone = 'good') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 6000 : 3500);
  }, []);

  /** confirm({ title, message, confirmLabel, danger, askReason }) resolves to false, true, or the typed reason. */
  const confirm = useCallback((opts) => new Promise((resolve) => {
    setReason('');
    setDialog({ ...opts, resolve });
  }), []);

  const close = (value) => { dialog?.resolve(value); setDialog(null); setBusy(false); };
  const reasonOk = !dialog?.askReason || reason.trim().length >= 5;

  return (
    <FeedbackContext.Provider value={{ toast, confirm }}>
      {children}
      <div className="fixed right-4 bottom-4 z-[60] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2 no-print" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="rise flex items-start gap-2.5 rounded-lg border border-line bg-card px-4 py-3 text-sm shadow-[0_6px_20px_rgb(11_18_32/0.12)]">
            {t.tone === 'bad' ? <AlertCircle size={18} className="mt-px shrink-0 text-bad" /> : <CheckCircle2 size={18} className="mt-px shrink-0 text-good" />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
      <Modal open={Boolean(dialog)} onClose={() => close(false)} title={dialog?.title}
        footer={<>
          <Button onClick={() => close(false)}>Go back</Button>
          <Button variant={dialog?.danger ? 'danger' : 'primary'} loading={busy} disabled={!reasonOk}
            onClick={() => { setBusy(true); close(dialog.askReason ? reason.trim() : true); }}>
            {dialog?.confirmLabel || 'Confirm'}
          </Button>
        </>}>
        <p className="text-sm text-ink-2">{dialog?.message}</p>
        {dialog?.askReason && (
          <Field label="Reason" required hint="At least 5 characters. Saved in the audit log" className="mt-4">
            <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </Modal>
    </FeedbackContext.Provider>
  );
}

export const useFeedback = () => useContext(FeedbackContext);
