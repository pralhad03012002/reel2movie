import { useEffect, useState, type FC } from 'react';
import { Check, Search } from 'lucide-react';
import { Sheet } from './ShareMode';
import { Avatar } from './avatar';
import type { Profile, useSocial } from '../useSocial';

type Social = ReturnType<typeof useSocial>;
export type FriendsTab = 'find' | 'requests' | 'friends';
const TABS: [FriendsTab, string][] = [['find', 'Find'], ['requests', 'Requests'], ['friends', 'Friends']];
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** Find / Requests / Friends. Everything shown is username + name (never email). */
export const FriendsPanel: FC<{ social: Social; unavailable?: string; initialTab?: FriendsTab; onClose: () => void }> = ({ social, unavailable, initialTab = 'find', onClose }) => {
  const { friends, incoming, outgoing, search, lookup, stateOf, addFriend, accept, decline, cancel, unfriend, socialError } = social;
  const fine = matchMedia('(pointer: fine)').matches; // no autofocus on touch: it would pop the keyboard over the sheet
  const [tab, setTab] = useState<FriendsTab>(initialTab);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Profile[] | null>(null); // null = not searched yet
  const [searchErr, setSearchErr] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState('');
  const [names, setNames] = useState<Record<string, Profile | null>>({});

  // debounced prefix search; a late answer for an older query is dropped
  useEffect(() => {
    const term = q.trim().replace(/^@/, '').toLowerCase();
    setSearchErr('');
    if (term.length < 2) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => {
      search(term).then((r) => live && setHits(r), (e) => { if (live) { setHits([]); setSearchErr(msg(e)); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps -- `search` is a fresh closure every render

  // names for the requests I sent (the list only holds uids)
  useEffect(() => {
    outgoing.filter((u) => !(u in names)).forEach((u) => { setNames((n) => ({ ...n, [u]: null })); lookup(u).then((p) => setNames((n) => ({ ...n, [u]: p }))); });
  }, [outgoing]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setErr('');
    try { await fn(); } catch (e) { setErr(msg(e)); }
    setBusy('');
  };

  const who = (p: { username: string; name: string }, uid: string) => (<><Avatar name={p.username} seed={p.username} /><span className="sh-who" data-uid={uid}><b>@{p.username}</b></span></>);

  const stateButton = (p: Profile) => {
    const s = stateOf(p.uid);
    if (s === 'self') return <span className="sh-small is-state">You</span>;
    if (s === 'friends') return <span className="sh-small is-state"><Check size={14} aria-hidden /> Friends</span>;
    if (s === 'requested') return <button type="button" className="sh-small is-state" disabled>Requested</button>;
    return <button type="button" className="sh-small" disabled={busy === p.uid} onClick={() => act(p.uid, () => addFriend(p))}>{s === 'incoming' ? 'Accept' : 'Add'}</button>;
  };

  return (
    <Sheet title="Friends" onClose={onClose}>
      {unavailable ? <div className="sh-empty"><p>{unavailable}</p></div> : (
        <>
          <div className="sh-tabs" role="tablist" aria-label="Friends" style={{ margin: '0 -20px' }}>
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`ft-${id}`} aria-selected={tab === id} aria-controls="ft-panel" onClick={() => { setTab(id); setErr(''); setConfirm(''); }}>
                {label}{id === 'requests' && incoming.length > 0 && <i aria-label={`${incoming.length} pending`}>{incoming.length}</i>}
              </button>
            ))}
          </div>
          {socialError && <p className="sh-note" role="status">Friends are not loading right now (a connection or setup problem). Lists and search may be out of date.</p>}
          <div id="ft-panel" role="tabpanel" aria-labelledby={`ft-${tab}`}>
            {tab === 'find' && (
              <>
                <label className="sh-find">
                  <Search size={17} aria-hidden />
                  <input data-autofocus={fine || undefined} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by username" aria-label="Search by username" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={21} />
                </label>
                {hits === null ? <p className="sh-lead">Type at least 2 letters of a username. Only usernames are searched, never emails.</p>
                : hits.length === 0 ? <div className="sh-empty"><p>{searchErr ? 'Search failed. Try again in a moment.' : `No one named “${q.trim().replace(/^@/, '')}”. Check the spelling.`}</p></div>
                : (
                  <ul className="sh-list" aria-label="Search results">
                    {hits.map((p) => <li key={p.uid} className="sh-row">{who(p, p.uid)}<div className="sh-acts">{stateButton(p)}</div></li>)}
                  </ul>
                )}
              </>
            )}
            {tab === 'requests' && (
              <>
                {!incoming.length && !outgoing.length && <div className="sh-empty"><p>No pending requests.</p></div>}
                {incoming.length > 0 && <h3 className="sh-sub">Wants to be friends</h3>}
                <ul className="sh-list">
                  {incoming.map((r) => (
                    <li key={r.fromUid} className="sh-row">{who({ username: r.fromUsername, name: r.fromName }, r.fromUid)}
                      <div className="sh-acts">
                        <button type="button" className="sh-small is-quiet" disabled={busy === r.fromUid} onClick={() => act(r.fromUid, () => decline(r))}>Decline</button>
                        <button type="button" className="sh-small" disabled={busy === r.fromUid} onClick={() => act(r.fromUid, () => accept(r))}>Accept</button>
                      </div>
                    </li>
                  ))}
                </ul>
                {outgoing.length > 0 && <h3 className="sh-sub">Sent by you</h3>}
                <ul className="sh-list">
                  {outgoing.map((u) => {
                    const p = names[u];
                    return (
                      <li key={u} className="sh-row">{p ? who(p, u) : <><Avatar name="?" seed={u} /><span className="sh-who"><b>Pending request</b></span></>}
                        <div className="sh-acts"><button type="button" className="sh-small is-quiet" disabled={busy === u} onClick={() => act(u, () => cancel(u))}>Cancel</button></div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {tab === 'friends' && (
              !friends.length ? <div className="sh-empty"><p>No friends yet.</p><button type="button" className="sh-primary" onClick={() => setTab('find')}>Find friends</button></div> : (
                  <ul className="sh-list">
                    {friends.map((f) => (
                      <li key={f.uid} className="sh-row">
                        {confirm === f.uid ? (
                          <>
                            <p className="sh-confirm">Remove <b>@{f.username}</b>? Picks they already sent you stay in your list.</p>
                            <div className="sh-acts">
                              <button type="button" className="sh-small is-quiet" onClick={() => setConfirm('')}>Keep</button>
                              <button type="button" className="sh-small" disabled={busy === f.uid} onClick={() => act(f.uid, async () => { await unfriend(f.uid); setConfirm(''); })}>Unfriend</button>
                            </div>
                          </>
                        ) : (
                          <>{who(f, f.uid)}<div className="sh-acts"><button type="button" className="sh-small is-quiet" onClick={() => setConfirm(f.uid)}>Unfriend</button></div></>
                        )}
                      </li>
                    ))}
                  </ul>
              )
            )}
          </div>
          {err && <p className="sh-err" role="alert">{err}</p>}
        </>
      )}
    </Sheet>
  );
};
