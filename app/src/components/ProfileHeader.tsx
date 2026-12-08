import type { FC } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { Avatar } from './avatar';
import './tokens.css';
import './Creators.css';

/** Channel-style header: big round avatar, title, one muted line, stat chips, an optional outside link. Generic: creators now, people later. */
export const ProfileHeader: FC<{
  name: string; // initials fallback when there is no image
  title: string;
  subtitle?: string;
  bio?: string; // untrusted text, clamped to three lines
  image?: string; // avatar url; initials when missing
  stats?: string[];
  action?: { href: string; label: string };
  onClear?: () => void;
  clearLabel?: string;
}> = ({ name, title, subtitle, bio, image, stats = [], action, onClear, clearLabel = 'Clear' }) => (
  <section className="ph">
    <div className="ph-av">{image ? <img src={image} alt="" /> : <Avatar name={name} seed={title} />}</div>
    <div className="ph-body">
      <h1 className="ph-title rp-display">{title}</h1>
      {subtitle && <p className="ph-sub">{subtitle}</p>}
      {bio && <p className="ph-bio">{bio}</p>}
      {stats.length > 0 && <ul className="ph-stats">{stats.map((s) => <li key={s}>{s}</li>)}</ul>}
      {(action || onClear) && (
        <div className="ph-acts">
          {action && <a className="ph-link" href={action.href} target="_blank" rel="noopener noreferrer">{action.label}<ExternalLink size={14} aria-hidden /></a>}
          {onClear && <button type="button" className="ph-clear" onClick={onClear}><X size={14} aria-hidden />{clearLabel}</button>}
        </div>
      )}
    </div>
  </section>
);
