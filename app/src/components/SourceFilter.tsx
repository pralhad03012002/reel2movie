import { type FC } from 'react';
import { Tabs } from './BrowseScreen';
import type { Source } from './types';

const LABELS: [Source, string][] = [['all', 'All'], ['mine', 'Mine'], ['shared', 'Shared']];

// Shown (genre home and Browse) when the chosen source has no picks.
export const SOURCE_EMPTY = {
  shared: { h: 'Nothing shared with you yet', p: 'When a friend sends you a pick, it shows up here.' },
  mine: { h: 'Nothing of your own here', p: 'Reels you save yourself show up here.' },
} as const;

/** Counts for the filter: mine = everything not shared. */
export const sourceCounts = (movies: { shared?: object }[]): Record<Source, number> => {
  const shared = movies.filter((m) => m.shared).length;
  return { all: movies.length, mine: movies.length - shared, shared };
};

/** Mine / Shared / All: a quieter pill than the Unwatched/Watched tabs, one control wherever picks are listed. */
export const SourceFilter: FC<{ value: Source; onChange: (s: Source) => void; counts: Record<Source, number> }> = ({ value, onChange, counts }) => (
  <Tabs variant="quiet" label="Show picks from" value={value} onChange={(s) => onChange(s as Source)} items={LABELS.map(([id, label]) => ({ id, label, count: counts[id] }))} />
);
