import type { FC } from 'react';

export const initials = (name: string) => name.replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
export const hue = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

/** Initials on a colour derived from the seed (a username). Decorative: the name is always next to it. */
export const Avatar: FC<{ name: string; seed: string }> = ({ name, seed }) => (
  <span className="sh-av" aria-hidden style={{ background: `hsl(${hue(seed)} 28% 30%)` }}>{initials(name || seed)}</span>
);
