import { useEffect, useState } from 'react';
import { IconArrowRight, IconSearch } from '@tabler/icons-react';
import type { StudentRow } from '../core/types.ts';
import { useData } from './api.ts';
import { go, useApp } from './app-state.ts';
import { Avatar, Dialog, Masked, StageTag } from './ui.tsx';

/** Ctrl K: find anyone, go anywhere. Typing a full phone number finds its student without showing the number. */
export function Palette({ pages, onClose }: { pages: { route: string; name: string }[]; onClose(): void }) {
  const { open } = useApp();
  const [q, setQ] = useState('');
  const [wanted, setWanted] = useState('');
  const [at, setAt] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setWanted(q.trim()), 160);
    return () => clearTimeout(timer);
  }, [q]);
  const { data } = useData<{ rows: StudentRow[] }>(wanted.length > 1 ? `/api/students?limit=7&q=${encodeURIComponent(wanted)}` : null);
  const matches = pages.filter((p) => p.name.toLowerCase().includes(q.toLowerCase().trim()));
  const items = [
    ...(wanted.length > 1 ? (data?.rows ?? []).map((s) => ({ key: s.id, run: () => open(s.id), view: <><Avatar name={s.name} /><span className="grow"><b className="strong">{s.name}</b> <span className="muted">{[s.programme, s.city].filter(Boolean).join(', ')}</span></span>{s.phone && <span className="hide-phone small"><Masked value={s.phone} /></span>}<span style={{ width: 116 }}><StageTag stage={s.stage} /></span></> })) : []),
    ...matches.map((p) => ({ key: p.route, run: () => go(p.route), view: <><span className="avatar"><IconArrowRight size={14} /></span><span>{p.name}</span></> })),
  ];
  const index = Math.min(at, Math.max(items.length - 1, 0));
  const choose = (i: number) => {
    onClose();
    items[i]?.run();
  };
  return (
    <Dialog className="palette" label="Find a student or page" onClose={onClose}>
      <div className="find">
        <IconSearch size={18} color="var(--ink-3)" />
        <input
          autoFocus aria-label="Find a student or page" placeholder="Name, city, or a full phone number" value={q}
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((index + 1) % items.length); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((index - 1 + items.length) % items.length); }
            if (e.key === 'Enter') { e.preventDefault(); choose(index); }
          }}
        />
      </div>
      <ul role="listbox" aria-label="Results">
        {items.map((item, i) => <li key={item.key}><button role="option" aria-selected={i === index} onMouseMove={() => setAt(i)} onClick={() => choose(i)}>{item.view}</button></li>)}
        {!items.length && <li className="muted" style={{ padding: 14 }}>{wanted === q.trim() && data ? `Nobody matches "${q}"` : 'Looking'}</li>}
      </ul>
    </Dialog>
  );
}
