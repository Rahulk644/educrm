import { useEffect, useRef, useState } from 'react';
import { IconMicrophone, IconMicrophoneOff, IconPhoneOff, IconVideo, IconVideoOff } from '@tabler/icons-react';
import { api, useSignal } from './api.ts';
import type { RtcMessage } from './rtc.ts';
import { camera, canVideo, connect } from './rtc.ts';
import { Picture } from '../student/VideoJoin.tsx';
import { length, useNow } from './ui.tsx';

export function VideoWindow({ room, name, iceServers = [], onClose }: { room: string; name: string; iceServers?: RTCIceServer[]; onClose(): void }) {
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const peer = useRef<ReturnType<typeof connect> | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const now = useNow(1000);
  const send = (message: RtcMessage) => void api('POST', `/api/video/${room}/signal`, message).catch(() => undefined);

  useEffect(() => {
    if (canVideo()) void camera().then((s) => { stream.current = s; setLocal(s); });
    return () => {
      peer.current?.close();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useSignal((signal) => {
    if (signal.type !== 'video' || signal.room !== room) return;
    const message = signal.message as RtcMessage;
    if (message.type === 'joined') {
      setSince(Date.now());
      if (canVideo()) {
        peer.current?.close();
        peer.current = connect({ local: stream.current, iceServers, send, onStream: setRemote });
        void peer.current.call();
      }
    } else if (message.type === 'left') end(false);
    else void peer.current?.receive(message);
  });

  const end = (tell = true) => {
    if (tell) void api('POST', `/api/video/${room}/end`, {}).catch(() => undefined);
    onClose();
  };
  const toggle = (kind: 'audio' | 'video', on: boolean) => stream.current?.getTracks().filter((t) => t.kind === kind).forEach((t) => (t.enabled = on));

  return (
    <section className="video" aria-label={`Video call with ${name}`}>
      <div className="stage-big">
        {since ? <Picture stream={remote} label={canVideo() ? name : `${name} has joined. Pictures are off in this preview`} /> : <div style={{ textAlign: 'center' }}><b className="strong" style={{ fontSize: 18 }}>Link sent to {name}</b><p style={{ opacity: 0.8 }}>The call starts when they tap it.</p></div>}
        <div className="self"><Picture stream={local} label="You" muted /></div>
      </div>
      <div className="bar">
        <span>{since ? length((now - since) / 1000) : 'Waiting'}</span>
        <span className="row">
          <button className="icon-btn" style={{ color: '#fff' }} aria-pressed={!mic} aria-label={mic ? 'Mute' : 'Unmute'} onClick={() => { toggle('audio', !mic); setMic(!mic); }}>{mic ? <IconMicrophone size={19} /> : <IconMicrophoneOff size={19} />}</button>
          <button className="icon-btn" style={{ color: '#fff' }} aria-pressed={!cam} aria-label={cam ? 'Stop camera' : 'Start camera'} onClick={() => { toggle('video', !cam); setCam(!cam); }}>{cam ? <IconVideo size={19} /> : <IconVideoOff size={19} />}</button>
          <button className="btn danger small" onClick={() => end()}><IconPhoneOff size={16} />End call</button>
        </span>
      </div>
    </section>
  );
}
