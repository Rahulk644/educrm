import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Icon } from '@tabler/icons-react';
import { IconAdjustments, IconCalendarCheck, IconChartBar, IconDoorEnter, IconDots, IconLayoutKanban, IconLogout, IconSearch, IconShieldLock, IconUsers, IconUsersGroup, IconX } from '@tabler/icons-react';
import type { Channel, Gate as GateState, Me, QueueItem } from '../core/types.ts';
import { CHANNEL_HOW, ROLE_NAME } from '../core/types.ts';
import type { Failure } from './api.ts';
import { api, clearCache, useData, useLive, useSignal, whenShutOut } from './api.ts';
import type { AppState } from './app-state.ts';
import { AppContext, clearRoute, go, useRoute } from './app-state.ts';
import { forgetDevice, hasToken, loadDevice, rememberToken } from './device.ts';
import { Gate, Mark, askGate } from './Gate.tsx';
import { Palette } from './Palette.tsx';
import { VideoWindow } from './VideoWindow.tsx';
import { Phone } from './demo/Phone.tsx';
import { Gateway } from './pages/Gateway.tsx';
import { MyDay, isUrgent } from './pages/MyDay.tsx';
import { Pipeline } from './pages/Pipeline.tsx';
import { Reports } from './pages/Reports.tsx';
import { Security } from './pages/Security.tsx';
import { Students } from './pages/Students.tsx';
import { Team } from './pages/Team.tsx';
import { WalkIn } from './pages/WalkIn.tsx';
import { StudentView } from './student/StudentView.tsx';
import { transport } from './transport.ts';
import { ChannelIcon, Empty, clock, cx, useNow } from './ui.tsx';

export function App() {
  const [gate, setGate] = useState<GateState | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  /** Why someone on a registered PC still cannot get in: a locked account, or a clock that is wrong. */
  const [stopped, setStopped] = useState<Failure | null>(null);
  const [offline, setOffline] = useState(false);

  const check = useCallback(async () => {
    try {
      const device = await loadDevice();
      const next = await askGate(device ? { 'x-device': device.id } : {});
      if (next.office && device && next.device === 'none') await forgetDevice();
      setOffline(false);
      if (next.office && next.device === 'active' && hasToken()) {
        try {
          setMe(await api<Me>('GET', '/api/me', undefined, { quiet: true }));
          setStopped(null);
        } catch (error) {
          const failure = error as Failure;
          if (failure.code === 'offline') throw failure;
          if (failure.code === 'signin' || failure.code === 'session') await rememberToken('');
          setMe(null);
          setStopped(failure.code === 'locked' || failure.code === 'clock' ? failure : null);
        }
      } else {
        setMe(null);
        setStopped(null);
      }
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
  return me && gate.office ? <Office key={me.id} me={me} gate={gate} recheck={check} /> : <Gate gate={gate} stopped={stopped} onPass={() => { clearCache(); void check(); }} retry={check} />;
}

/** `group` starts a new group in the menu, so seven pages read as two or three small sets. */
export type Page = { route: string; name: string; icon: Icon; view: React.ReactNode; group?: boolean };
type Toast = { id: number; message: string; studentId?: string; about?: string; channel?: Channel; bad?: boolean };

function pagesFor(me: Me): Page[] {
  const students = { route: 'students', name: 'Students', icon: IconUsers, view: <Students /> };
  const pipeline = { route: 'pipeline', name: 'Pipeline', icon: IconLayoutKanban, view: <Pipeline /> };
  const walkIn = { route: 'walk-in', name: 'Walk-ins', icon: IconDoorEnter, view: <WalkIn /> };
  const team = { route: 'team', name: me.role === 'lead' ? 'My team' : 'Team', icon: IconUsersGroup, view: <Team /> };
  const reports = { route: 'reports', name: me.role === 'lead' ? 'Reports' : 'Overview', icon: IconChartBar, view: <Reports /> };
  const waiting = (name: string) => ({ route: 'day', name, icon: IconCalendarCheck, view: <MyDay title={name} /> });
  if (me.role === 'counsellor') return [waiting('My day'), students, pipeline, walkIn];
  if (me.role === 'lead') return [team, waiting('Waiting'), { ...students, group: true }, pipeline, walkIn, { ...reports, group: true }];
  return [
    reports, team,
    { ...students, group: true }, pipeline, walkIn,
    { route: 'security', name: 'Security', icon: IconShieldLock, view: <Security />, group: true },
    { route: 'gateway', name: 'Gateway', icon: IconAdjustments, view: <Gateway /> },
  ];
}

const findKeys = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

function Office({ me, gate, recheck }: { me: Me; gate: GateState; recheck(): Promise<void> }) {
  useLive();
  const pages = useMemo(() => pagesFor(me), [me]);
  const home = pages[0]!;
  const route = useRoute(home.route);
  const linked = route.startsWith('student-') ? `stu_${route.slice(8)}` : null;
  const page = pages.find((p) => p.route === route) ?? home;

  const [openId, setOpenId] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [video, setVideo] = useState<{ room: string; name: string; iceServers?: RTCIceServer[] } | null>(null);
  const [phone, setPhone] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [alerts, setAlerts] = useState(me.unseenAlerts);
  const counter = useRef(0);
  // A manager's list is loaded on the Team page, where it is shown, so the log says only what was seen.
  const queue = useData<QueueItem[]>(me.role === 'manager' ? null : '/api/queue', (s) => s.type === 'student' || s.type === 'queue');

  const toast = useCallback((message: string, options: Omit<Toast, 'id' | 'message'> = {}) => {
    const id = (counter.current += 1);
    const who = options.studentId ?? options.about;
    setToasts((all) => {
      // One notice per student. The demo's own says who got them, so its words stay.
      const twin = who ? all.find((t) => (t.studentId ?? t.about) === who) : undefined;
      const words = twin?.about && !options.about ? twin.message : message;
      return [...all.filter((t) => t !== twin).slice(-2), { ...twin, ...options, id, message: words }];
    });
  }, []);
  const alertsSeen = useCallback(() => {
    setAlerts(0);
    void api('POST', '/api/alerts/seen', {}).catch(() => undefined);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  // One at a time, the newest in front. Each gets its full time once it is on top, so none goes by unseen.
  const notice = toasts.at(-1);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => dismiss(notice.id), notice.bad ? 8000 : 6000);
    return () => clearTimeout(timer);
  }, [notice, dismiss]);

  const app = useMemo((): AppState => ({
    me,
    open: setOpenId,
    find: () => setFinding(true),
    toast,
    startVideo: setVideo,
    focus: setFocus,
    alertsSeen,
    queue: { data: queue.data, error: queue.error },
  }), [me, toast, alertsSeen, queue.data, queue.error]);

  useEffect(() => setOpenId(null), [route]);
  // The title names the page and never the student: browsers keep titles in their history.
  useEffect(() => {
    document.title = `${linked ? 'Student' : page.name} · EduCRM`;
    return () => void (document.title = 'EduCRM');
  }, [linked, page.name]);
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
      const how = signal.channel === 'call' ? 'is calling' : signal.channel === 'walkin' ? 'is at reception' : `wrote ${CHANNEL_HOW[signal.channel]}`;
      if (signal.studentId !== focus) toast(`${signal.name} ${how}`, { studentId: signal.studentId, channel: signal.channel });
    }
    if (signal.type === 'alert' && me.role === 'manager') {
      toast(signal.title, { bad: true });
      setAlerts((n) => n + 1);
    }
    if (signal.type === 'locked' || signal.type === 'settings') void recheck();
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
    clearRoute();
    await recheck();
  };

  const withPhone = phone && focus !== null;
  const now = useNow();
  const urgent = queue.data?.filter((item) => isUrgent(item, now)).length ?? 0;
  const badge = (route: string) => (route === 'day' ? [urgent, 'to do first'] : route === 'security' ? [alerts, 'new alerts'] : [0, '']) as [number, string];
  const inOffice = `In the office, ${me.device.label}`;
  return (
    <AppContext value={app}>
      <div className={cx('app', me.demo && 'demo', withPhone && 'with-phone')} style={{ '--bar': me.demo ? '40px' : '0px' } as React.CSSProperties}>
        {me.demo && <DemoBar me={me} gate={gate} phone={phone} setPhone={setPhone} recheck={recheck} toast={toast} focus={focus} />}
        <div className="shell" inert={openId !== null}>
          <nav className="nav" aria-label="Main">
            <div className="brand"><Mark /><span className="clip">EduCRM<small className="clip">{me.institute}</small></span></div>
            <button className="find-btn" onClick={app.find} title={`Find a student (${findKeys})`}><IconSearch size={16} aria-hidden /><span className="label clip">Find a student</span><kbd aria-hidden>{findKeys}</kbd></button>
            {pages.map((p) => (
              <a key={p.route} href={`#${p.route}`} className={cx(p.group && 'group')} title={withPhone ? p.name : undefined} aria-current={!linked && p.route === page.route ? 'page' : undefined}>
                <p.icon size={18} stroke={1.8} aria-hidden /><span className="label">{p.name}</span>
                <Badge of={badge(p.route)} />
              </a>
            ))}
            <div className="where">
              <span className="ok" title={inOffice}><IconShieldLock size={16} aria-hidden /><span className="label">{inOffice}</span></span>
              <div className="row"><span className="grow"><b className="clip" style={{ display: 'block' }}>{me.name}</b><span className="tiny">{ROLE_NAME[me.role]}</span></span><button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}><IconLogout size={18} /></button></div>
            </div>
          </nav>
          <main className="main">
            {linked ? <StudentView id={linked} onClose={() => go(home.route)} closing="back" /> : <div className="page" key={page.route}>{page.view}</div>}
            <Watermark me={me} />
          </main>
          <nav className="bottom-nav" aria-label="Main">
            {pages.slice(0, 4).map((p) => <a key={p.route} href={`#${p.route}`} aria-current={!linked && p.route === page.route ? 'page' : undefined}><p.icon size={20} stroke={1.8} aria-hidden />{p.name}</a>)}
            {pages.length > 4 && <button onClick={app.find} aria-current={!linked && pages.indexOf(page) >= 4 ? 'page' : undefined}><IconDots size={20} stroke={1.8} aria-hidden />More</button>}
          </nav>
        </div>
        {openId && <Sheet onClose={() => setOpenId(null)}><StudentView id={openId} onClose={() => setOpenId(null)} closing="x" /><Watermark me={me} /></Sheet>}
        {finding && <Palette pages={pages} onClose={() => setFinding(false)} />}
        {video && <VideoWindow key={video.room} {...video} onClose={() => setVideo(null)} />}
        {withPhone && <Phone studentId={focus} onClose={() => setPhone(false)} />}
        <div className="toasts" role="status">
          {notice && (
            <div key={notice.id} className={cx('toast', notice.bad && 'bad', toasts.length > 1 && 'more')}>
              {notice.channel && <ChannelIcon channel={notice.channel} size={18} />}
              <span className="grow">{notice.message}</span>
              {notice.studentId && <button className="btn" onClick={() => { dismiss(notice.id); setOpenId(notice.studentId!); }}>Open</button>}
              <button className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(notice.id)}><IconX size={14} /></button>
            </div>
          )}
        </div>
      </div>
    </AppContext>
  );
}

/** Red, because someone is waiting or a manager has not looked yet. Nothing else in the menu is. */
const Badge = ({ of: [n, what] }: { of: [number, string] }) => n > 0 && <span className="n" title={`${n} ${what}`}>{n}<span className="sr"> {what}</span></span>;

/** A student opened over another page. The page behind waits; the demo phone beside it still works. */
function Sheet({ onClose, children }: { onClose(): void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    box.current?.focus();
    return () => from?.focus();
  }, [from]);
  return (
    <>
      <div className="sheet-back" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Student" tabIndex={-1} ref={box}>{children}</div>
    </>
  );
}

/** A photo of the screen carries the name of whoever took it, their PC and the time. */
function Watermark({ me }: { me: Me }) {
  const now = useNow();
  const text = `${me.name}, ${me.device.label}, ${clock(now)}`.replace(/[<&]/g, '');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='560' height='300'><text x='150' y='160' transform='rotate(-20 280 150)' font-family='sans-serif' font-size='15'>${text}</text></svg>`;
  return <div className="watermark" aria-hidden style={{ maskImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` }} />;
}

function DemoBar({ me, gate, phone, setPhone, recheck, toast, focus }: { me: Me; gate: GateState; phone: boolean; setPhone(on: boolean): void; recheck(): Promise<void>; toast: AppState['toast']; focus: string | null }) {
  const { preview } = transport();
  const as = async (userId: string) => {
    const { token } = await api<{ token: string }>('POST', '/api/demo/sign-in', { userId });
    await rememberToken(token);
    clearCache();
    clearRoute();
    await recheck();
  };
  const newcomer = async () => {
    const response = await transport().office('/sim/newcomer', { method: 'POST', body: '{}' });
    const got = (await response.json()) as { studentId: string; owner: string | null; name: string; channel: Channel } | null;
    if (got) toast(`${got.name} got in touch. Given to ${got.owner ?? 'the next free counsellor'}.`, { about: got.studentId, channel: got.channel });
  };
  return (
    <div className="demo-bar" role="toolbar" aria-label="Demo controls">
      <span className="tiny">Demo, signed in as</span>
      <span className="segment">{gate.demoAccounts.map((a) => <button key={a.id} aria-pressed={a.id === me.id} title={a.name} onClick={() => a.id !== me.id && void as(a.id)}>{ROLE_NAME[a.role]}</button>)}</span>
      <span className="gap" />
      <span className="row">
        <button className="btn quiet" aria-pressed={phone} onClick={() => (focus || phone ? setPhone(!phone) : toast('Open a student first, then pick up their phone'))}>Student's phone</button>
        <button className="btn quiet" onClick={() => void newcomer()}>New student</button>
        {preview ? <button className="btn quiet" onClick={() => { preview.setHome(true); void recheck(); }}>Open it from home</button>
          : gate.homeUrl && <a className="btn quiet" href={gate.homeUrl} target="_blank" rel="noreferrer">Open it from home</a>}
      </span>
    </div>
  );
}
