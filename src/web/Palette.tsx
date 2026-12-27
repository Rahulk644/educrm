import { useEffect, useRef, useState } from 'react';
import { IconSearch, IconUser } from '@tabler/icons-react';
import type { StudentRow } from '../core/types.ts';
import type { Page } from './App.tsx';
import { useData } from './api.ts';
import { go, useApp } from './app-state.ts';
import { Dialog, Masked, StageTag } from './ui.tsx';

/** Find anyone, go anywhere. Typing a full phone number finds its student without showing the number. */
export function Palette({ pages, onClose }: { pages: Page[]; onClose(): void }) {
  const { open } = useApp();
  const [q, setQ] = useState('');
  const [wanted, setWanted] = useState('');
  const [at, setAt] = useState(0);
  const [hurry, setHurry] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // Every search is written to the access log, so it waits for the typing to stop.
  useEffect(() => {
    const timer = setTimeout(() => setWanted(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const { data, error } = useData<{ rows: StudentRow[] }>(wanted.length > 1 ? `/api/students?limit=7&q=${encodeURIComponent(wanted)}` : null);
  const items = [
    ...(wanted.length > 1 ? (data?.rows ?? []) : []).map((s) => ({
      key: s.id, run: () => open(s.id),
      view: <><IconUser size={18} stroke={1.8} aria-hidden /><span className="grow clip"><b>{s.name}</b> <span className="muted">{[s.programme, s.city].filter(Boolean).join(', ')}</span></span>{s.phone && <span className="muted roomy-only"><Masked value={s.phone} /></span>}<span className="stage-col"><StageTag stage={s.stage} /></span></>,
    })),
    ...pages.filter((p) => p.name.toLowerCase().includes(q.toLowerCase().trim())).map((p) => ({ key: p.route, run: () => go(p.route), view: <><p.icon size={18} stroke={1.8} aria-hidden />{p.name}</> })),
  ];
  const index = Math.min(at, items.length - 1);
  useEffect(() => void list.current?.children[index]?.scrollIntoView({ block: 'nearest' }), [index]);
  const choose = (i: number) => {
    if (!items[i]) return;
    onClose();
    items[i].run();
  };
  // Enter pressed before the answer is in waits for it, so it never opens someone from the search before.
  const settled = q.trim() === wanted && (wanted.length < 2 || Boolean(data ?? error));
  useEffect(() => {
    if (!hurry || !settled) return;
    setHurry(false);
    choose(index);
  }); // eslint-disable-line -- runs once the results have settled
  const step = (by: number) => items.length && setAt((index + by + items.length) % items.length);
  return (
    <Dialog className="palette" label="Find a student or page" onClose={onClose}>
      <div className="find">
        <IconSearch size={20} aria-hidden />
        <input
          autoFocus role="combobox" aria-expanded aria-controls="found" aria-activedescendant={items[index] && `found-${items[index].key}`} aria-label="Find a student or page"
          placeholder="Name, city or full phone number" autoComplete="off" value={q}
          onChange={(e) => { setQ(e.target.value); setAt(0); setHurry(false); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
            if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
            if (e.key === 'Enter') { e.preventDefault(); setWanted(q.trim()); setHurry(true); }
          }}
        />
      </div>
      <ul role="listbox" id="found" aria-label="Results" ref={list}>
        {items.map((item, i) => <li key={item.key} id={`found-${item.key}`} role="option" aria-selected={i === index} onPointerMove={() => i !== index && setAt(i)} onClick={() => choose(i)}>{item.view}</li>)}
        {!items.length && <li className="none">{error ? error.message : wanted === q.trim() && data ? `Nobody matches “${q.trim()}”` : 'Looking'}</li>}
      </ul>
    </Dialog>
  );
}
