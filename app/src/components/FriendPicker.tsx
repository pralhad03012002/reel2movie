import { useState, type FC } from 'react';
import { Check } from 'lucide-react';
import { Sheet } from './ShareMode';
import { Avatar } from './avatar';
import { canSend } from '../social-lib.js';
import type { Friend } from '../useSocial';

/** Step 2 of sharing: choose one friend, Send. `unavailable` = friends cannot work right now (no username / connection). */
export const FriendPicker: FC<{
  friends: Friend[]; picked: Set<string>; unavailable?: string;
  onSend: (friendUid: string) => Promise<void>; onClose: () => void; onFindFriends: () => void;
}> = ({ friends, picked, unavailable, onSend, onClose, onFindFriends }) => {
  const [chosen, setChosen] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const friend = friends.find((f) => f.uid === chosen); // a friend removed mid-pick is simply no longer chosen
  const n = picked.size;
  const send = async () => {
    if (!friend || sending || !canSend(picked, friend.uid)) return;
    setSending(true); setError('');
    try { await onSend(friend.uid); } catch (e) { setError(e instanceof Error ? e.message : 'Could not send. Check your connection and try again.'); setSending(false); }
  };
  const none = unavailable || !friends.length;
  return (
    <Sheet
      title="Send to a friend"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="sh-ghost" onClick={onClose}>Back to picks</button>
          {none ? !unavailable && <button type="button" className="sh-primary" onClick={onFindFriends}>Find friends</button>
            : <button type="button" className="sh-primary" disabled={!canSend(picked, friend?.uid) || sending} onClick={send}>{sending ? 'Sending…' : `Send ${n} ${n === 1 ? 'pick' : 'picks'}`}</button>}
        </>
      )}
    >
      {unavailable ? <div className="sh-empty"><p>{unavailable}</p></div>
      : !friends.length ? (
        <div className="sh-empty">
          <p>You have no friends here yet. Find a friend by their username, and once they accept you can send them your {n === 1 ? 'pick' : `${n} picks`}.</p>
        </div>
      ) : (
        <>
          <p className="sh-lead">{n} {n === 1 ? 'pick' : 'picks'} to send. They show up in your friend's list straight away.</p>
          <ul className="sh-list" role="radiogroup" aria-label="Friend to send to">
            {friends.map((f, i) => (
              <li key={f.uid}>
                <label className="sh-row">
                  <input type="radio" name="friend" value={f.uid} checked={chosen === f.uid} onChange={() => setChosen(f.uid)} data-autofocus={i === 0 || undefined} />
                  <Avatar name={f.username} seed={f.username} />
                  <span className="sh-who"><b>@{f.username}</b></span>
                  <span className="sh-tick" aria-hidden>{chosen === f.uid && <Check size={14} strokeWidth={3} />}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p className="sh-err" role="alert">{error}</p>}
    </Sheet>
  );
};
