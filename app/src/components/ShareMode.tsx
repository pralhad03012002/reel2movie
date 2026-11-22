import { useEffect, useId, useRef, type FC, type ReactNode } from 'react';
import { Share2, Users, X } from 'lucide-react';
import './tokens.css';
import './Share.css';

/** Permanent header actions: Share (starts/cancels share mode) and Friends (badge = pending requests). Sits in the account slot. */
export const HeaderActions: FC<{ selecting: boolean; pending: number; onShare: () => void; onFriends: () => void }> = ({ selecting, pending, onShare, onFriends }) => (
  <div className="sh-actions">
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
