import { useEffect, useState } from 'react';
import { IconCheck, IconChevronRight, IconClock, IconLock, IconX } from '@tabler/icons-react';
import type { Gate as GateState } from '../core/types.ts';
import { ROLE_NAME } from '../core/types.ts';
import type { Failure } from './api.ts';
import { api } from './api.ts';
import { createKey, rememberDevice, rememberToken } from './device.ts';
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

type LockState = 'pass' | 'fail' | 'asked' | 'wait';

/** Three locks, in order. The first one that fails says why, and what to do about it. */
export function Gate({ gate, stopped, onPass, retry }: { gate: GateState; stopped: Failure | null; onPass(): void; retry(): void }) {
  const registered = gate.device === 'active';
  // Until the first PC is registered there is no manager to ask, so only the setup code helps.
  const waiting = gate.device === 'pending' && !gate.needsSetup;
  const locked = stopped?.code === 'locked';
  const { preview } = transport();
  const locks: [string, LockState, string][] = [
    ['On the office network', gate.office ? 'pass' : 'fail', gate.office ? '' : 'You are somewhere else. No student data was sent to this screen, and this try was logged.'],
    ['On a registered PC', !gate.office ? 'wait' : registered ? 'pass' : waiting ? 'asked' : 'fail', registered ? (gate.deviceLabel ?? '') : ''],
    ['Signed in', gate.office && registered && stopped ? 'fail' : 'wait', !stopped ? '' : locked ? stopped.message : 'Set its date and time to automatic, then try again.'],
  ];
  const title = !gate.office ? 'EduCRM only opens in the office'
    : waiting ? 'Ask a manager to approve this PC'
    : gate.device === 'revoked' ? 'This PC was removed'
    : !registered ? 'This PC is not registered yet'
    : stopped ? (locked ? 'This account is locked' : "This PC's clock is wrong")
    : `Sign in to ${gate.institute}`;

  return (
    <main className="gate">
      <div className="gate-in">
        <div className="stack" style={{ gap: 12 }}><div className="row"><Mark /><b style={{ fontSize: 16 }}>EduCRM</b></div><h1>{title}</h1></div>
        <ul className="locks">
          {locks.map(([name, state, note]) => (
            <li key={name} className={state}>
              <span className="mark">{state === 'pass' ? <IconCheck size={14} stroke={3} aria-label="Passed" /> : state === 'fail' ? <IconX size={14} stroke={3} aria-label="Stopped here" /> : state === 'asked' ? <IconClock size={14} stroke={2.5} aria-label="Waiting for a manager" /> : <IconLock size={14} aria-hidden />}</span>
              <span className="strong">{name}</span>
              {note && <p>{note}</p>}
            </li>
          ))}
        </ul>
        {!gate.office ? <div>{preview?.atHome ? <button className="btn primary big" onClick={() => { preview.setHome(false); retry(); }}>Go back to the office</button> : <button className="btn" onClick={retry}>Check again</button>}</div>
          : waiting ? <Pending code={gate.pairCode} retry={retry} />
          : !registered ? <Register key={String(gate.needsSetup)} needsSetup={gate.needsSetup} retry={retry} />
          : stopped ? <div className="row"><button className="btn" onClick={retry}>Try again</button>{locked && <button className="btn quiet" onClick={() => void rememberToken('').then(retry)}>Sign in as someone else</button>}</div>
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
    <div className="stack" style={{ gap: 8 }}>
      <p>Read this code to your manager. They approve it under Security.</p>
      <div className="code">{code}</div>
      <p className="tiny" role="status">This page opens by itself once they do.</p>
    </div>
  );
}

function Register({ needsSetup, retry }: { needsSetup: boolean; retry(): void }) {
  const [label, setLabel] = useState(needsSetup ? 'Manager PC' : '');
  const [code, setCode] = useState(new URLSearchParams(location.search).get('setup') ?? '');
  const [problem, setProblem] = useState('');
  const register = async () => {
    if (!isSecureContext) return setProblem('Open EduCRM at its https address. Browsers keep a key for this PC only on a secure page.');
    setProblem('');
    try {
      const { key, publicKey } = await createKey();
      const { id } = await api<{ id: string }>('POST', '/api/devices/request', { label, publicKey, ...(needsSetup ? { setupCode: code } : {}) });
      await rememberDevice(id, label, key);
      if (location.search) history.replaceState(null, '', location.pathname);
      retry();
    } catch (failure) {
      setProblem((failure as Failure).message ?? 'This browser could not create a key.');
      if ((failure as Failure).code === 'setup-code') retry(); // Someone may have used the code on another PC meanwhile.
    }
  };
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void register(); }}>
      <label className="field"><span>Name of this PC <span className="hint">as on its sticker</span></span><input className="input" placeholder="Desk 4" value={label} onChange={(e) => setLabel(e.target.value)} required /></label>
      {needsSetup && <label className="field"><span>Setup code <span className="hint">from the server window. It works once</span></span><input className="input" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} required /></label>}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="row"><button className="btn primary big">{needsSetup ? 'Register this PC' : 'Ask to register this PC'}</button></div>
      {needsSetup && <p className="tiny">Only the first PC needs the code. After that, a manager approves each new one.</p>}
    </form>
  );
}

function SignIn({ gate, onPass }: { gate: GateState; onPass(): void }) {
  const [form, setForm] = useState({ email: '', password: '' });
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(!gate.demo);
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
  if (!typing) {
    return (
      <div className="accounts">
        {gate.demoAccounts.map((account) => (
          <button key={account.id} disabled={busy} onClick={() => void enter('/api/demo/sign-in', { userId: account.id })}>
            <Avatar name={account.name} />
            <span><b>{ROLE_NAME[account.role]}</b><br /><span className="muted">{account.name}. {account.blurb}</span></span>
            <IconChevronRight size={18} aria-hidden />
          </button>
        ))}
        {problem && <p className="problem" role="alert">{problem}</p>}
        <p className="tiny">Demo office with made-up students, so no password is needed. A real office signs in with an email and password.</p>
        <div><button className="link" onClick={() => setTyping(true)}>Sign in with a test login instead</button></div>
      </div>
    );
  }
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void enter('/api/sign-in', form); }}>
      <label className="field"><span>Work email</span><input className="input" type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
      <label className="field"><span>Password</span><input className="input" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="row"><button className="btn primary big" disabled={busy}>Sign in</button>{gate.demo && <button type="button" className="btn quiet" onClick={() => { setProblem(''); setTyping(false); }}>Back</button>}</div>
      {gate.demo && (
        <div className="stack test-logins">
          <p className="tiny">Test logins. Press one to fill it in. They all use the password <b>{gate.demoPassword}</b></p>
          {gate.demoAccounts.map(({ id, role, email }) => <button key={id} type="button" onClick={() => setForm({ email, password: gate.demoPassword ?? '' })}><span>{ROLE_NAME[role]}</span><b>{email}</b></button>)}
        </div>
      )}
    </form>
  );
}

export const askGate = async (headers: Record<string, string>): Promise<GateState> => (await transport().office('/api/gate', { headers })).json() as Promise<GateState>;
