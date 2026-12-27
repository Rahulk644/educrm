import { useEffect, useRef, useState } from 'react';
import { IconMicrophone, IconMicrophoneOff, IconPhoneOff, IconVideo, IconVideoOff } from '@tabler/icons-react';
import { api, useSignal } from './api.ts';
import type { RtcMessage } from './rtc.ts';
import { camera, canVideo, connect, release } from './rtc.ts';
import { Picture } from '../student/VideoJoin.tsx';
import { length, useSeconds } from './ui.tsx';

export function VideoWindow({ room, name, iceServers = [], onClose }: { room: string; name: string; iceServers?: RTCIceServer[]; onClose(): void }) {
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [missing, setMissing] = useState('');
  const peer = useRef<ReturnType<typeof connect> | null>(null);
  const own = useRef<Promise<MediaStream | null>>(Promise.resolve(null));
  const closed = useRef(false);
  const now = useSeconds();
  const send = (message: RtcMessage) => void api('POST', `/api/video/${room}/signal`, message).catch(() => undefined);

  useEffect(() => {
    if (canVideo()) {
      own.current = camera().then((found) => {
        setLocal(found.stream);
        setMissing(found.missing);
        return found.stream;
      });
    }
    return () => {
      closed.current = true;
      peer.current?.close();
      void own.current.then(release); // Also when the browser was still asking for the camera.
    };
  }, []);

  /** They may join while the browser is still asking for our camera. Then the call starts as soon as it has an answer. */
  const start = async () => {
    const stream = await own.current;
    if (closed.current) return;
    peer.current?.close();
    peer.current = connect({ local: stream, iceServers, send, onStream: setRemote });
    await peer.current.call();
  };

  useSignal((signal) => {
    if (signal.type !== 'video' || signal.room !== room) return;
    const message = signal.message as RtcMessage;
    if (message.type === 'joined') {
      setSince(Date.now());
      if (canVideo()) void start();
    } else if (message.type === 'left') end(false);
    else void peer.current?.receive(message);
  });

  const end = (tell = true) => {
    if (tell) void api('POST', `/api/video/${room}/end`, {}).catch(() => undefined);
    onClose();
  };
  const has = (kind: string) => local?.getTracks().some((t) => t.kind === kind);
  const toggle = (kind: 'audio' | 'video', on: boolean) => local?.getTracks().filter((t) => t.kind === kind).forEach((t) => (t.enabled = on));

  return (
    <section className="video" aria-label={`Video call with ${name}`}>
      <div className="picture">
        {since ? <Picture stream={remote} label={canVideo() ? name : `${name} has joined. Pictures are off in this preview`} /> : <div role="status"><b style={{ fontSize: 20, lineHeight: '28px' }}>Link sent to {name}</b><p>The call starts when they tap it.</p></div>}
        <div className="self"><Picture stream={local} label="You" muted /></div>
      </div>
      <div className="bar">
        <span>{since ? length((now - since) / 1000) : 'Waiting'}</span>
        <span className="missing" role="status">{missing}</span>
        <span className="row">
          {has('audio') && <button className="icon-btn" aria-pressed={!mic} aria-label={mic ? 'Mute' : 'Unmute'} onClick={() => { toggle('audio', !mic); setMic(!mic); }}>{mic ? <IconMicrophone size={19} /> : <IconMicrophoneOff size={19} />}</button>}
          {has('video') && <button className="icon-btn" aria-pressed={!cam} aria-label={cam ? 'Stop camera' : 'Start camera'} onClick={() => { toggle('video', !cam); setCam(!cam); }}>{cam ? <IconVideo size={19} /> : <IconVideoOff size={19} />}</button>}
          <button className="btn danger" onClick={() => end()}><IconPhoneOff size={16} aria-hidden />End call</button>
        </span>
      </div>
    </section>
  );
}
