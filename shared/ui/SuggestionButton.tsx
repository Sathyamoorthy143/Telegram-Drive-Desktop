import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Lightbulb, Loader2, Send, X } from 'lucide-react';

export interface SuggestionInput {
  message: string;
  contact?: string;
}

export interface SuggestionDialogProps {
  open: boolean;
  onClose: () => void;
  /** Sends the suggestion. Must reject on failure. */
  onSubmit: (input: SuggestionInput) => Promise<void>;
}

export interface SuggestionButtonProps {
  /** Sends the suggestion. Must reject on failure. */
  onSubmit: (input: SuggestionInput) => Promise<void>;
  /** Class for the trigger button. */
  className?: string;
}

const MAX_MESSAGE = 2000;
const MAX_CONTACT = 200;
const defaultTrigger =
  'inline-flex h-8 w-8 items-center justify-center rounded-lg text-telegram-subtext hover:text-telegram-text hover:bg-telegram-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 transition-colors';

/** Pull a readable message out of an API error body when possible. */
function friendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; detail?: unknown };
      const msg = typeof parsed.error === 'string' ? parsed.error : typeof parsed.detail === 'string' ? parsed.detail : '';
      if (msg) return msg;
    } catch {
      // fall through to the raw text
    }
  }
  if (trimmed && trimmed.length <= 200 && !trimmed.startsWith('<')) return trimmed;
  return 'Could not send your suggestion. Please try again.';
}

/**
 * The suggestion form dialog. Used by SuggestionButton and the top-bar
 * tools menu on web, Android and Windows.
 */
export function SuggestionDialog({ open, onClose, onSubmit }: SuggestionDialogProps) {
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const close = () => {
    if (sending) return;
    setError(null);
    setSent(false);
    onClose();
  };

  useEffect(() => {
    if (open) {
      setError(null);
      setSent(false);
    }
  }, [open]);

  useEffect(() => {
    if (open && !sent && !sending) areaRef.current?.focus();
  }, [open, sent, sending]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = message.trim();
    if (text.length < 3) {
      setError('Please write your suggestion first.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await onSubmit({ message: text, contact: contact.trim() || undefined });
      setSent(true);
      setMessage('');
      setContact('');
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(() => {
        setSent(false);
        onClose();
      }, 1800);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="suggestion-dialog-title"
        className="glass-modal w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-telegram-border">
          <h3 id="suggestion-dialog-title" className="flex items-center gap-2 text-sm font-semibold text-telegram-text">
            <Lightbulb className="h-4 w-4 text-telegram-primary" aria-hidden="true" />
            Send a suggestion
          </h3>
          <button
            type="button"
            onClick={close}
            disabled={sending}
            className="p-1.5 rounded-lg text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 disabled:opacity-50"
            title="Close"
            aria-label="Close suggestion dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {sent ? (
          <div className="px-5 py-8 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-green-500" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-telegram-text">Thank you!</p>
            <p className="mt-1 text-xs text-telegram-subtext">Your suggestion was sent to the team.</p>
          </div>
        ) : (
          <form onSubmit={submit} className="p-5 space-y-4" noValidate>
            <div>
              <label htmlFor="suggestion-message" className="block text-xs font-medium text-telegram-text mb-1.5">
                Your suggestion
              </label>
              <textarea
                id="suggestion-message"
                ref={areaRef}
                value={message}
                onChange={(e) => { setMessage(e.target.value); if (error) setError(null); }}
                maxLength={MAX_MESSAGE}
                rows={5}
                placeholder="Describe an idea, a bug, or something that would make the app better."
                aria-invalid={error ? true : undefined}
                className="w-full resize-none rounded-xl border border-telegram-border bg-telegram-hover/40 px-3 py-2 text-sm text-telegram-text placeholder:text-telegram-subtext focus:outline-none focus:border-telegram-primary/60 focus:ring-2 focus:ring-telegram-primary/20"
              />
              <div className="mt-1 flex justify-end text-[10px] text-telegram-subtext tabular-nums">
                {message.length}/{MAX_MESSAGE}
              </div>
            </div>

            <div>
              <label htmlFor="suggestion-contact" className="block text-xs font-medium text-telegram-text mb-1.5">
                Contact <span className="font-normal text-telegram-subtext">(optional)</span>
              </label>
              <input
                id="suggestion-contact"
                type="text"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={MAX_CONTACT}
                placeholder="Email or Telegram username"
                className="w-full rounded-xl border border-telegram-border bg-telegram-hover/40 px-3 py-2 text-sm text-telegram-text placeholder:text-telegram-subtext focus:outline-none focus:border-telegram-primary/60 focus:ring-2 focus:ring-telegram-primary/20"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={close}
                disabled={sending}
                className="px-3.5 py-2 rounded-lg text-sm text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending || message.trim().length < 3}
                className="inline-flex items-center gap-2 rounded-lg bg-telegram-primary px-3.5 py-2 text-sm font-medium text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Top-bar icon button + dialog for sending a suggestion to the team.
 * Used by the web, Android and Windows apps.
 */
export function SuggestionButton({ onSubmit, className = defaultTrigger }: SuggestionButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
        title="Send a suggestion"
        aria-label="Send a suggestion"
        aria-haspopup="dialog"
      >
        <Lightbulb className="h-4 w-4" aria-hidden="true" />
      </button>
      <SuggestionDialog open={open} onClose={() => setOpen(false)} onSubmit={onSubmit} />
    </>
  );
}
