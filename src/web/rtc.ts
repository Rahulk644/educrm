// A direct picture-and-sound connection between two browsers. The gateway only carries the introductions;
// the call itself never passes through a third party.

import { transport } from './transport.ts';

export type RtcMessage =
  | { type: 'joined' }
  | { type: 'left' }
  | { type: 'offer' | 'answer'; sdp: string }
  | { type: 'ice'; candidate: RTCIceCandidateInit };

/** The one-tab demo has no camera access, so it shows the call without pictures. */
export const canVideo = () => !transport().preview && typeof RTCPeerConnection !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

export async function camera(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: { echoCancellation: true } });
  } catch {
    return null; // No camera, or the person said no. The call can still go on one-sided.
  }
}

export function connect(options: { local: MediaStream | null; iceServers: RTCIceServer[]; send(message: RtcMessage): void; onStream(stream: MediaStream): void }) {
  const peer = new RTCPeerConnection({ iceServers: options.iceServers });
  const early: RTCIceCandidateInit[] = [];
  options.local?.getTracks().forEach((track) => peer.addTrack(track, options.local!));
  if (!options.local) {
    peer.addTransceiver('video', { direction: 'recvonly' });
    peer.addTransceiver('audio', { direction: 'recvonly' });
  }
  peer.ontrack = (event) => event.streams[0] && options.onStream(event.streams[0]);
  peer.onicecandidate = (event) => event.candidate && options.send({ type: 'ice', candidate: event.candidate.toJSON() });

  return {
    async call() {
      await peer.setLocalDescription(await peer.createOffer());
      options.send({ type: 'offer', sdp: peer.localDescription!.sdp });
    },
    async receive(message: RtcMessage) {
      if (message.type === 'offer') {
        await peer.setRemoteDescription({ type: 'offer', sdp: message.sdp });
        await peer.setLocalDescription(await peer.createAnswer());
        options.send({ type: 'answer', sdp: peer.localDescription!.sdp });
      } else if (message.type === 'answer') {
        await peer.setRemoteDescription({ type: 'answer', sdp: message.sdp });
      } else if (message.type === 'ice') {
        if (peer.remoteDescription) await peer.addIceCandidate(message.candidate);
        else early.push(message.candidate);
        return;
      }
      for (const candidate of early.splice(0)) await peer.addIceCandidate(candidate);
    },
    close: () => peer.close(),
  };
}
