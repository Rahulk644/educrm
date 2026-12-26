import { useEffect, useState } from 'react';
import { IconCheck, IconLock, IconX } from '@tabler/icons-react';
import type { Gate as GateState } from '../core/types.ts';
import { ROLE_NAME } from '../core/types.ts';
import type { Failure } from './api.ts';
import { api } from './api.ts';
import { createKey, forgetDevice, rememberDevice, rememberToken } from './device.ts';
import { transport } from './transport.ts';
import { Avatar } from './ui.tsx';

/** The dots that stand for a hidden number, as a mark. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden>
      <rect width="28" height="28" rx="7" fill="var(--blue)" />
      <circle cx="7.5" cy="14" r="2.3" fill="#fff" /><circle cx="14" cy="14" r="2.3" fill="#fff" />
      <path d="M19 10.4h3.4v7.2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type LockState = 'pass' | 'fail' | 'wait';

/** Three locks, in order. The first one that fails says why, and what to do about it. */
export function Gate({ gate, locked, onPass, retry }: { gate: GateState; locked: string | null; onPass(): void; retry(): void }) {
  const registered = gate.device === 'active';
  const { preview } = transport();
  const locks: [string, LockState, string][] = [
    ['On the office network', gate.office ? 'pass' : 'fail', gate.office ? '' : 'You are somewhere else. No student data was sent to this screen, and this try was logged.'],
    ['On a registered PC', !gate.office ? 'wait' : registered ? 'pass' : 'fail', registered ? (gate.deviceLabel ?? '') : ''],
    ['Signed in', !gate.office || !registered ? 'wait' : locked ? 'fail' : 'wait', locked ?? ''],
  ];
  const title = !gate.office ? 'EduCRM only opens in the office'
    : gate.device === 'pending' ? 'Ask a manager to approve this PC'
    : gate.device === 'revoked' ? 'This PC was removed'
    : !registered ? 'This PC is not registered yet'
    : locked ? 'This account is locked'
    : `Sign in to ${gate.institute}`;

  return (
    <main className="gate">
      <div className="gate-in">
        <div className="row"><Mark /><b className="strong" style={{ fontSize: 16 }}>EduCRM</b></div>
        <h1>{title}</h1>
        <ul className="locks">
          {locks.map(([name, state, note]) => (
            <li key={name} className={state}>
              <span className="mark">{state === 'pass' ? <IconCheck size={15} stroke={3} /> : state === 'fail' ? <IconX size={15} stroke={3} /> : <IconLock size={14} />}</span>
              <span className="strong">{name}</span>
              {note && <p>{note}</p>}
            </li>
          ))}
        </ul>
        {!gate.office ? <div>{preview?.atHome ? <button className="btn primary" onClick={() => { preview.setHome(false); retry(); }}>Go back to the office</button> : <button className="btn" onClick={retry}>Check again</button>}</div>
          : gate.device === 'pending' ? <Pending code={gate.pairCode} retry={retry} />
          : !registered ? <Register needsSetup={gate.needsSetup} revoked={gate.device === 'revoked'} retry={retry} />
          : locked ? <div><button className="btn" onClick={retry}>Try again</button></div>
          : <SignIn gate={gate} onPass={onPass} />}
      </div>
    </main>
  );
}

function Pending({ code, retry }: { code: string | null; retry(): void }) {
  useEffect(() => {
    const timer = setInterval(retry, 3000);
    return () => clearInterval(timer);
  }, [retry]);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <p>Read this code to your manager. They approve it under Security.</p>
      <div className="code">{code}</div>
      <p className="muted small">This page opens by itself once they do.</p>
    </div>
  );
}

function Register({ needsSetup, revoked, retry }: { needsSetup: boolean; revoked: boolean; retry(): void }) {
  const [label, setLabel] = useState(needsSetup ? 'Manager office' : '');
  const [code, setCode] = useState(new URLSearchParams(location.search).get('setup') ?? '');
  const [problem, setProblem] = useState('');
  const register = async () => {
    if (!isSecureContext) return setProblem('Open EduCRM at its https address. Browsers keep a key for this PC only on a secure page.');
    setProblem('');
    try {
      const { key, publicKey } = await createKey();
      const { id } = await api<{ id: string }>('POST', '/api/devices/request', { label, publicKey, ...(needsSetup && code ? { setupCode: code } : {}) });
      await rememberDevice(id, label, key);
      if (location.search) history.replaceState(null, '', location.pathname);
      retry();
    } catch (failure) {
      setProblem((failure as Failure).message ?? 'This browser could not create a key.');
    }
  };
  return (
    <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); void (revoked ? forgetDevice().then(register) : register()); }}>
      <label className="field"><span>Name of this PC <span className="hint">as on its sticker</span></span><input className="input" placeholder="Desk 4" value={label} onChange={(e) => setLabel(e.target.value)} required /></label>
      {needsSetup && <label className="field"><span>Setup code <span className="hint">from the server window. It works once</span></span><input className="input" value={code} onChange={(e) => setCode(e.target.value)} /></label>}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div><button className="btn primary">{needsSetup ? 'Register this PC' : 'Ask to register this PC'}</button></div>
    </form>
  );
}

function SignIn({ gate, onPass }: { gate: GateState; onPass(): void }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const enter = async (path: string, body: object) => {
    setBusy(true);
    setProblem('');
    try {
      const { token } = await api<{ token: string }>('POST', path, body);
      await rememberToken(token);
      onPass();
    } catch (failure) {
      setProblem((failure as Failure).message);
    }
    setBusy(false);
  };
  if (gate.demo) {
    return (
      <div className="accounts">
        {gate.demoAccounts.map((account) => (
          <button key={account.id} disabled={busy} onClick={() => void enter('/api/demo/sign-in', { userId: account.id })}>
            <Avatar name={account.name} big />
            <span><b className="strong">{ROLE_NAME[account.role]}</b><br /><span className="muted">{account.name}. {account.blurb}</span></span>
          </button>
        ))}
        {problem && <p className="problem" role="alert">{problem}</p>}
        <p className="tiny">Demo office with made-up students. A real office signs in with an email and password.</p>
      </div>
    );
  }
  return (
    <form style={{ display: 'grid', gap: 14 }} onSubmit={(e) => { e.preventDefault(); void enter('/api/sign-in', form); }}>
      <label className="field"><span>Work email</span><input className="input" type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
      <label className="field"><span>Password</span><input className="input" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div><button className="btn primary" disabled={busy}>Sign in</button></div>
    </form>
  );
}

export const askGate = async (headers: Record<string, string>): Promise<GateState> => (await transport().office('/api/gate', { headers })).json() as Promise<GateState>;
