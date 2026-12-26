import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconAdjustments, IconCalendarCheck, IconChartBar, IconDoorEnter, IconLayoutKanban, IconLogout, IconSearch, IconShieldLock, IconUsers, IconUsersGroup } from '@tabler/icons-react';
import type { Channel, Gate as GateState, Me, QueueItem } from '../core/types.ts';
import { CHANNEL_NAME, ROLE_NAME } from '../core/types.ts';
import { Failure, api, clearCache, useData, useLive, useSignal, whenShutOut } from './api.ts';
import type { AppState } from './app-state.ts';
import { AppContext, go, useRoute } from './app-state.ts';
import { forgetDevice, hasToken, loadDevice, rememberToken } from './device.ts';
import { Gate, Mark, askGate } from './Gate.tsx';
import { Palette } from './Palette.tsx';
import { VideoWindow } from './VideoWindow.tsx';
import { Phone } from './demo/Phone.tsx';
import { Gateway } from './pages/Gateway.tsx';
import { MyDay } from './pages/MyDay.tsx';
import { Pipeline } from './pages/Pipeline.tsx';
import { Reports } from './pages/Reports.tsx';
import { Security } from './pages/Security.tsx';
import { Students } from './pages/Students.tsx';
import { Team } from './pages/Team.tsx';
import { WalkIn } from './pages/WalkIn.tsx';
import { StudentView } from './student/StudentView.tsx';
import { transport } from './transport.ts';
import { ChannelIcon, Empty, clock } from './ui.tsx';

export function App() {
  const [gate, setGate] = useState<GateState | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const check = useCallback(async () => {
    try {
      const device = await loadDevice();
      const next = await askGate(device ? { 'x-device': device.id } : {});
      if (next.office && device && next.device === 'none') await forgetDevice();
      setOffline(false);
      if (next.office && next.device === 'active' && hasToken()) {
        try {
          setMe(await api<Me>('GET', '/api/me'));
          setLocked(null);
        } catch (failure) {
          setMe(null);
          setLocked(failure instanceof Failure && failure.code === 'locked' ? failure.message : null);
        }
      } else setMe(null);
      setGate(next);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    whenShutOut((failure) => {
      if (failure.code === 'signin' || failure.code === 'session') void rememberToken('');
      clearCache();
      void check();
    });
    void check();
  }, [check]);

  if (offline) return <main className="gate"><Empty title="The office server is not answering"><p>Check this PC's network cable or Wi-Fi, then try again.</p><button className="btn" onClick={() => void check()}>Try again</button></Empty></main>;
  if (!gate) return null;
  return me && gate.office ? <Office key={me.id} me={me} gate={gate} recheck={check} /> : <Gate gate={gate} locked={locked} onPass={() => { clearCache(); void check(); }} retry={check} />;
}

type Page = { route: string; name: string; icon: typeof IconUsers; view: React.ReactNode; title?: string };
type Toast = { id: number; message: string; studentId?: string; about?: string; channel?: Channel; bad?: boolean };

function Office({ me, gate, recheck }: { me: Me; gate: GateState; recheck(): Promise<void> }) {
  useLive();
  const pages = useMemo((): Page[] => {
    const students = { route: 'students', name: 'Students', icon: IconUsers, view: <Students /> };
    const pipeline = { route: 'pipeline', name: 'Pipeline', icon: IconLayoutKanban, view: <Pipeline /> };
    const walkIn = { route: 'walk-in', name: 'Walk-ins', icon: IconDoorEnter, view: <WalkIn />, title: 'Someone walked in' };
    const day = { route: 'day', name: 'My day', icon: IconCalendarCheck, view: <MyDay /> };
    const team = { route: 'team', name: me.role === 'lead' ? 'My team' : 'Team', icon: IconUsersGroup, view: <Team /> };
    const reports = { route: 'reports', name: 'Reports', icon: IconChartBar, view: <Reports /> };
    if (me.role === 'counsellor') return [day, students, pipeline, walkIn];
    if (me.role === 'lead') return [team, { ...day, name: 'Waiting', title: 'Who is waiting in my team' }, students, pipeline, reports, walkIn];
    return [
      { ...reports, name: 'Overview' }, team, students, pipeline,
      { route: 'security', name: 'Security', icon: IconShieldLock, view: <Security /> },
      { route: 'gateway', name: 'Gateway', icon: IconAdjustments, view: <Gateway /> },
      walkIn,
    ];
  }, [me]);

  const route = useRoute(pages[0]!.route);
  const [openId, setOpenId] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [video, setVideo] = useState<{ room: string; name: string; iceServers?: RTCIceServer[] } | null>(null);
  const [phone, setPhone] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const counter = useRef(0);

  const toast = useCallback((message: string, options: Omit<Toast, 'id' | 'message'> = {}) => {
    const id = (counter.current += 1);
    const who = options.studentId ?? options.about;
    setToasts((all) => {
      // One notice per student. The demo's own says who got them, so its words stay.
      const twin = who ? all.find((t) => (t.studentId ?? t.about) === who) : undefined;
      const words = twin?.about && !options.about ? twin.message : message;
      return [...all.filter((t) => t !== twin).slice(-3), { ...twin, ...options, id, message: words }];
    });
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), options.bad ? 7000 : 5000);
  }, []);

  const linked = route.startsWith('student-') ? `stu_${route.slice(8)}` : null;
  const page = pages.find((p) => p.route === route) ?? pages[0]!;
  const app = useMemo((): AppState => ({
    me,
    open: (id) => setOpenId(id),
    close: () => setOpenId(null),
    toast,
    startVideo: setVideo,
    focus: setFocus,
  }), [me, toast]);

  useEffect(() => setOpenId(null), [route]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFinding(true);
      }
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setOpenId(null);
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, []);
  useSignal((signal) => {
    if (signal.type === 'incoming') {
      const how = signal.channel === 'call' ? 'is calling' : signal.channel === 'walkin' ? 'is at reception' : `wrote on ${CHANNEL_NAME[signal.channel]}`;
      if (signal.studentId !== focus) toast(`${signal.name} ${how}`, { studentId: signal.studentId, channel: signal.channel });
    }
    if (signal.type === 'alert' && me.role === 'manager') toast(signal.title, { bad: true });
    if (signal.type === 'locked') void recheck();
  });

  // Lists cannot be selected at all. This catches what is left: selecting a whole page and copying it.
  useEffect(() => {
    const copy = (e: ClipboardEvent) => {
      const letters = getSelection()?.toString().length ?? 0;
      if (letters < 400) return;
      e.preventDefault();
      toast('Copying a whole page is blocked. This try was logged.', { bad: true });
      void api('POST', '/api/copied', { letters }).catch(() => undefined);
    };
    document.addEventListener('copy', copy);
    return () => document.removeEventListener('copy', copy);
  }, [toast]);

  const signOut = async () => {
    await api('POST', '/api/sign-out', {}).catch(() => undefined);
    await rememberToken('');
    clearCache();
    go('');
    await recheck();
  };

  return (
    <AppContext value={app}><div style={{ display: 'contents', '--bar': me.demo ? '38px' : '0px' } as React.CSSProperties}>
      {me.demo && <DemoBar me={me} gate={gate} phone={phone} setPhone={setPhone} recheck={recheck} toast={toast} focus={focus} />}
      <div className={phone && focus ? 'shell beside-phone' : 'shell'} style={{ height: 'calc(100% - var(--bar))' }}>
        <nav className="nav" aria-label="Main">
          <div className="brand"><Mark /><span>EduCRM<small className="clip">{me.institute}</small></span></div>
          {pages.map((p) => (
            <a key={p.route} href={`#${p.route}`} aria-current={!linked && p.route === page.route ? 'page' : undefined}><p.icon size={18} stroke={1.8} />{p.name}{p.route === 'day' && <Late />}</a>
          ))}
          <div className="where">
            <span className="ok"><IconShieldLock size={16} />In the office, {me.device.label}</span>
            <div className="row"><span className="grow"><b className="strong clip" style={{ display: 'block' }}>{me.name}</b><span className="tiny">{ROLE_NAME[me.role]}</span></span><button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><IconLogout size={17} /></button></div>
          </div>
        </nav>
        <main className="main">
          <header className="top">
            <h1 className="grow clip">{linked ? 'Student' : page.title ?? page.name}</h1>
            <button className="search" onClick={() => setFinding(true)} aria-label="Find a student"><IconSearch size={16} /><span>Find a student</span><kbd>Ctrl K</kbd></button>
          </header>
          {linked ? <StudentView id={linked} onClose={() => go(pages[0]!.route)} /> : <Fill key={page.route}>{page.view}</Fill>}
          <Watermark me={me} />
        </main>
        <nav className="bottom-nav" aria-label="Main">
          {pages.map((p) => <a key={p.route} href={`#${p.route}`} aria-current={p.route === page.route ? 'page' : undefined}><p.icon size={21} stroke={1.8} />{p.name}</a>)}
        </nav>
      </div>
      {openId && (
        <>
          <div className="sheet-back" onClick={() => setOpenId(null)} />
          <div className={phone && focus ? 'sheet beside' : 'sheet'} role="dialog" aria-label="Student"><StudentView id={openId} onClose={() => setOpenId(null)} closeIcon={matchMedia('(max-width: 820px)').matches ? 'back' : 'x'} /><Watermark me={me} /></div>
        </>
      )}
      {finding && <Palette pages={pages} onClose={() => setFinding(false)} />}
      {video && <VideoWindow key={video.room} {...video} onClose={() => setVideo(null)} />}
      {phone && (focus ? <Phone studentId={focus} onClose={() => setPhone(false)} /> : null)}
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <button key={t.id} className="toast" style={t.bad ? { borderColor: 'var(--late)' } : undefined} onClick={() => { setToasts((all) => (t.studentId ? [] : all.filter((x) => x.id !== t.id))); if (t.studentId) setOpenId(t.studentId); }}>
            {t.channel && <ChannelIcon channel={t.channel} size={18} />}<span className="grow">{t.message}</span>{t.studentId && <span className="strong" style={{ color: 'var(--blue-ink)' }}>Open</span>}
          </button>
        ))}
      </div>
    </div></AppContext>
  );
}

const Fill = ({ children }: { children: React.ReactNode }) => <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{children}</div>;

/** How many people have waited past their time, next to "My day". */
function Late() {
  const { data } = useData<QueueItem[]>('/api/queue', (s) => s.type === 'student' || s.type === 'queue');
  const late = data?.filter((i) => i.overdue).length ?? 0;
  return data ? <span className={late ? 'n late' : 'n'}>{late || data.filter((i) => i.reason !== 'quiet').length}</span> : null;
}

/** A photo of the screen carries the name of whoever took it. */
function Watermark({ me }: { me: Me }) {
  const text = `${me.name}, ${me.device.label}, ${clock(Date.now())}`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='190'><text x='10' y='120' transform='rotate(-20 180 95)' font-family='sans-serif' font-size='15' fill='${matchMedia('(prefers-color-scheme: dark)').matches ? 'white' : 'black'}'>${text.replace(/[<&]/g, '')}</text></svg>`;
  return <div className="watermark" aria-hidden style={{ backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` }} />;
}

function DemoBar({ me, gate, phone, setPhone, recheck, toast, focus }: { me: Me; gate: GateState; phone: boolean; setPhone(on: boolean): void; recheck(): Promise<void>; toast: AppState['toast']; focus: string | null }) {
  const { preview } = transport();
  const as = async (userId: string) => {
    const { token } = await api<{ token: string }>('POST', '/api/demo/sign-in', { userId });
    await rememberToken(token);
    clearCache();
    go('');
    await recheck();
  };
  const newcomer = async () => {
    const response = await transport().office('/sim/newcomer', { method: 'POST', body: '{}' });
    const got = (await response.json()) as { studentId: string; owner: string | null; name: string; channel: Channel } | null;
    if (got) toast(`${got.name} got in touch by ${CHANNEL_NAME[got.channel]}. Given to ${got.owner ?? 'the next free counsellor'}.`, { about: got.studentId, channel: got.channel });
  };
  return (
    <div className="demo-bar" role="toolbar" aria-label="Demo controls" style={{ height: 'var(--bar)' }}>
      <span className="strong">Demo</span>
      {gate.demoAccounts.map((a) => <button key={a.id} aria-pressed={a.id === me.id} onClick={() => a.id !== me.id && void as(a.id)}>{ROLE_NAME[a.role]}</button>)}
      <span style={{ width: 8, flex: 'none' }} />
      <button aria-pressed={phone} onClick={() => (focus || phone ? setPhone(!phone) : toast('Open a student first, then pick up their phone'))}>Student's phone</button>
      <button onClick={() => void newcomer()}>New student</button>
      {preview ? <button onClick={() => { preview.setHome(true); void recheck(); }}>Open it from home</button> : gate.homeUrl && <a href={gate.homeUrl} target="_blank" rel="noreferrer" style={{ color: 'inherit', whiteSpace: 'nowrap' }}>Open it from home</a>}
    </div>
  );
}

