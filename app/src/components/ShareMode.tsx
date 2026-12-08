import { useEffect, useId, useRef, type FC, type ReactNode } from 'react';
import { Search, Share2, Users, X } from 'lucide-react';
import './tokens.css';
import './Share.css';

/** Permanent header actions: Search (overlay), Share (starts/cancels share mode) and Friends (badge = pending requests). Sits in the account slot. */
export const HeaderActions: FC<{ selecting: boolean; pending: number; onSearch: () => void; onShare: () => void; onFriends: () => void }> = ({ selecting, pending, onSearch, onShare, onFriends }) => (
  <div className="sh-actions">
    <button type="button" className="sh-btn" data-search onClick={onSearch} aria-label="Search movies and shows" aria-keyshortcuts="/">
      <Search size={16} aria-hidden /><span className="sh-lbl">Search</span>
    </button>
    <button type="button" className="sh-btn" data-share aria-pressed={selecting} onClick={onShare} aria-label="Share recommendations">
      <Share2 size={16} aria-hidden /><span className="sh-lbl">Share</span>
    </button>
    <button type="button" className="sh-btn" onClick={onFriends} aria-label={pending ? `Friends, ${pending} pending ${pending === 1 ? 'request' : 'requests'}` : 'Friends'}>
      <Users size={16} aria-hidden /><span className="sh-lbl">Friends</span>
      {pending > 0 && <span className="sh-dot" aria-hidden>{pending > 9 ? '9+' : pending}</span>}
    </button>
  </div>
);

/** Sticky bar while picking. */
export const ShareBar: FC<{ count: number; hidden: number; onNext: () => void; onCancel: () => void }> = ({ count, hidden, onNext, onCancel }) => (
  <div className="sh-bar" role="region" aria-label="Share picks">
    <p className="sh-hint" aria-live="polite">{count ? `${count} selected` : 'Tap posters to pick'}{hidden > 0 && ` · ${hidden} hidden by this view`}</p>
    <button type="button" className="sh-ghost" onClick={onCancel}>Cancel</button>
    <button type="button" className="sh-primary" data-next disabled={count === 0} onClick={onNext}>Share recommendations ({count})</button>
  </div>
);

/** Modal on a native <dialog>: top layer, inert page behind, built-in focus trap, Esc and focus return. Centred card on desktop, bottom sheet on phones. */
export const Sheet: FC<{ title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }> = ({ title, onClose, children, footer }) => {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = box.current!;
    d.showModal();
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => { if (d.open) d.close(); }; // restores focus to what opened it
  }, []);
  return (
    <dialog ref={box} className="sh-sheet" aria-labelledby={id} onClose={(e) => { if (!e.currentTarget.open) onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <header className="sh-head">
        <h2 id={id} className="rp-display">{title}</h2>
        <button type="button" className="sh-x" aria-label="Close" onClick={onClose}><X size={18} aria-hidden /></button>
      </header>
      <div className="sh-body">{children}</div>
      {footer && <footer className="sh-foot">{footer}</footer>}
    </dialog>
  );
};

/** The message toast. Inside the search overlay it must live in the dialog (the top layer hides everything outside it), so it is shared. */
export const Toast: FC<{ message: string; onDismiss: () => void; className: string; autoDismiss?: boolean }> = ({ message, onDismiss, className, autoDismiss }) => {
  useEffect(() => { if (!autoDismiss) return; const t = setTimeout(onDismiss, 6000); return () => clearTimeout(t); }, [message]); // eslint-disable-line react-hooks/exhaustive-deps -- a new message restarts the timer
  return (
  <div role="status" className={`fixed left-1/2 z-[80] ${className} flex w-[min(30rem,calc(100vw-32px))] -translate-x-1/2 items-start gap-3 rounded-xl border border-[var(--rp-line-strong)] bg-[var(--rp-raised)] py-3 pl-4 pr-2 text-[13.5px] shadow-[0_16px_40px_-8px_var(--rp-shadow)]`}>
    <p className="flex-1 pt-1 leading-snug">{message}</p>
    <button type="button" aria-label="Dismiss message" onClick={onDismiss} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--rp-muted)] hover:bg-white/[0.08]"><X size={16} aria-hidden /></button>
  </div>
  );
};
