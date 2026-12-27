import { useEffect, useState } from 'react';
import { buyerName } from '../lib/people.js';

// A quiet "Saved" note next to the numbers. Never a pop-up; fades after a few seconds.
export function SavedNote({ save, className = '' }) {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (save?.state !== 'saved') return undefined;
    setFresh(true);
    const t = setTimeout(() => setFresh(false), 4000);
    return () => clearTimeout(t);
  }, [save?.state, save?.savedAt]);
  const text = save?.state === 'saving' ? 'Saving…'
    : save?.state === 'error' ? save.message || 'Did not save.'
    : save?.state === 'saved' ? `✓ Saved. ${buyerName()} can see it.`
    : '';
  return (
    <span
      role="status"
      aria-live="polite"
      data-saved-note={save?.state || 'idle'}
      className={`text-sm transition-opacity duration-700 ${save?.state === 'error' ? 'text-red-700' : 'text-good'} ${save?.state === 'saved' && !fresh ? 'opacity-60' : 'opacity-100'} ${className}`}
    >
      {text}
    </span>
  );
}
