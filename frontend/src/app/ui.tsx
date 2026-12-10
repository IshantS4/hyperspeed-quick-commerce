import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertCircle, Inbox, LoaderCircle, X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

export const label = (value: string) => value.replaceAll('_', ' ');
const dateTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: 'Asia/Kolkata',
});
export const timestamp = (value: string | null | undefined) =>
  value ? dateTime.format(new Date(value)) : '—';

export function requestErrorDescription(message: string, subject: string) {
  if (/failed to fetch|network|timed out|timeout|load failed/i.test(message)) {
    return `The operations service could not be reached. Check the backend connection; ${subject} will refresh automatically when it is available.`;
  }
  return message || `Unable to load ${subject}. Please try again shortly.`;
}

export function DataState({
  kind,
  title,
  description,
  compact = false,
}: {
  kind: 'loading' | 'error' | 'empty';
  title: string;
  description?: string;
  compact?: boolean;
}) {
  const Icon =
    kind === 'loading'
      ? LoaderCircle
      : kind === 'error'
        ? AlertCircle
        : Inbox;
  return (
    <div
      className="data-state"
      data-kind={kind}
      data-compact={compact}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      <span className="data-state-icon" aria-hidden="true">
        <Icon size={17} />
      </span>
      <span className="data-state-copy">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
    </div>
  );
}

export function Status({ value }: { value: string }) {
  return (
    <span className="pill" data-status={value}>
      {label(value)}
    </span>
  );
}

export function Capacity({
  used,
  max,
  tone,
  name,
}: {
  used: number;
  max: number;
  tone: string;
  name: string;
}) {
  return (
    <div className="capacity" data-tone={tone}>
      <progress aria-label={name} value={used} max={max} />
      <span className="mono">
        {used} / {max}
      </span>
    </div>
  );
}

export function Pager({
  page,
  size,
  total,
  change,
}: {
  page: number;
  size: number;
  total: number;
  change: (page: number) => void;
}) {
  return (
    <div className="pager">
      <span className="mono">
        {total ? Math.min((page - 1) * size + 1, total) : 0}–
        {Math.min(page * size, total)} of {total}
      </span>
      <button disabled={page <= 1} onClick={() => change(page - 1)}>
        Previous
      </button>
      <button disabled={page * size >= total} onClick={() => change(page + 1)}>
        Next
      </button>
    </div>
  );
}

export function Overlay({
  open,
  close,
  title,
  drawer = false,
  children,
}: {
  open: boolean;
  close: () => void;
  title: string;
  drawer?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && open && !element.open) element.showModal();
  }, [open]);
  const reduce = useReducedMotion();
  return (
    <dialog
      ref={dialog}
      className="overlay"
      data-drawer={drawer}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <AnimatePresence onExitComplete={() => dialog.current?.close()}>
        {open && (
          <motion.section
            key="panel"
            className="overlay-panel panel"
            initial={
              reduce
                ? false
                : { opacity: 0, x: drawer ? 24 : 0, y: drawer ? 0 : 8 }
            }
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={
              reduce
                ? { opacity: 1 }
                : { opacity: 0, x: drawer ? 24 : 0, y: drawer ? 0 : 8 }
            }
            transition={{ duration: reduce ? 0 : 0.18 }}
          >
            <div className="panel-header">
              <h2 id={titleId}>{title}</h2>
              <button
                className="icon-button"
                aria-label="Close"
                onClick={close}
              >
                <X size={17} />
              </button>
            </div>
            {children}
          </motion.section>
        )}
      </AnimatePresence>
    </dialog>
  );
}
