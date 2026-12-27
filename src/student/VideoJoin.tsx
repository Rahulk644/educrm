import { useEffect, useRef, useState } from 'react';
import { IconPhoneOff, IconUser } from '@tabler/icons-react';
import { readEvents } from '../web/api.ts';
import type { RtcMessage } from '../web/rtc.ts';
import { camera, canVideo, connect, release } from '../web/rtc.ts';
import { transport } from '../web/transport.ts';
import { OFFLINE } from './Chat.tsx';

/** The page behind a video link. One tap to join, nothing to install. */
export function VideoJoin({ token, onLeave }: { token: string; onLeave?: () => void }) {
  const [host, setHost] = useState<{ host: string; institute: string; iceServers: RTCIceServer[] } | null>(null);
  const [state, setState] = useState<'ready' | 'joining' | 'on' | 'over'>('ready');
  const [problem, setProblem] = useState('');
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [missing, setMissing] = useState('');
  const closed = useRef(false);
  const leave = useRef<(tell?: boolean) => void>(() => undefined);

  const send = (message: RtcMessage) => transport().gateway('/gw/video/signal', { method: 'POST', headers: { 'x-room': token }, body: JSON.stringify(message) });

  useEffect(() => {
    void transport().gateway('/gw/video/room', { headers: { 'x-room': token } }).then(async (r) => (r.ok ? setHost(await r.json()) : setProblem(((await r.json()) as { error: string }).error))).catch(() => setProblem(OFFLINE));
    return () => {
      closed.current = true;
      leave.current();
    };
  }, [token]);

  const join = async () => {
    setState('joining'); // The browser may be asking for the camera. A second tap must not join twice.
    const { stream, missing } = canVideo() ? await camera() : { stream: null, missing: '' };
    if (closed.current) return release(stream);
    setLocal(stream);
    setMissing(missing);
    setState('on');
    const stop = new AbortController();
    const peer = canVideo() ? connect({ local: stream, iceServers: host?.iceServers ?? [], send: (m) => void send(m), onStream: setRemote }) : null;
    leave.current = (tell = true) => {
      leave.current = () => undefined;
      stop.abort();
      peer?.close();
      release(stream);
      if (tell) void send({ type: 'left' });
      setState('over');
      onLeave?.();
    };
    const response = await transport().gateway('/gw/video/stream', { headers: { 'x-room': token }, signal: stop.signal });
    if (!response.ok) {
      leave.current(false);
      setProblem(((await response.json()) as { error: string }).error);
      return;
    }
    void readEvents(response, (data) => {
      const message = JSON.parse(data) as RtcMessage;
      if (message.type === 'left') leave.current(false);
      else void peer?.receive(message);
    }).catch(() => undefined);
    await send({ type: 'joined' });
  };

  if (problem) return <div className="chat-start"><p>{problem}</p></div>;
  if (state === 'over') return <div className="chat-start"><h1>The call has ended</h1><p>You can close this page.</p></div>;
  if (state === 'ready' || state === 'joining') {
    return (
      <div className="chat-start" style={{ justifyItems: 'center', textAlign: 'center' }}>
        <span className="avatar big"><IconUser size={20} aria-hidden /></span>
        <h1>{host ? `${host.host} from ${host.institute} is waiting` : 'Checking your link'}</h1>
        <button className="btn primary big" disabled={!host || state === 'joining'} onClick={() => void join()}>Join video call</button>
      </div>
    );
  }
  return (
    <div style={{ position: 'relative', flex: 1, display: 'grid', background: '#20242d', color: '#fff', minHeight: 260 }}>
      <Picture stream={remote} label={host?.host ?? 'Counsellor'} />
      <div style={{ position: 'absolute', right: 10, top: 10, width: '30%', aspectRatio: '3 / 4', borderRadius: 8, overflow: 'hidden', background: '#363d4b', display: 'grid' }}><Picture stream={local} label="You" muted /></div>
      {missing && <p role="status" style={{ position: 'absolute', inset: 'auto 16px 84px', padding: '8px 12px', borderRadius: 8, background: 'rgb(20 23 30 / 0.8)', fontSize: 14, lineHeight: '20px', textAlign: 'center' }}>{missing}</p>}
      <button className="round" aria-label="Leave the call" onClick={() => leave.current()} style={{ position: 'absolute', bottom: 16, left: 'calc(50% - 27px)', background: 'var(--late-solid)' }}><IconPhoneOff /></button>
    </div>
  );
}

export function Picture({ stream, label, muted }: { stream: MediaStream | null; label: string; muted?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  const seen = Boolean(stream?.getVideoTracks().length); // Without a camera there is still sound to play.
  return (
    <>
      {stream && <video ref={ref} autoPlay playsInline muted={muted} aria-label={label} style={seen ? { width: '100%', height: '100%', objectFit: 'cover', gridArea: '1 / 1' } : { position: 'absolute', width: 1, height: 1, opacity: 0 }} />}
      {!seen && <div style={{ display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 8, gridArea: '1 / 1' }}><IconUser size={34} /><span>{label}</span></div>}
    </>
  );
}
