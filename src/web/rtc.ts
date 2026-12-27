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

/** What this device can add to the call. Many office PCs have no camera, or a meeting is using it, so sound alone will do. */
export async function camera(): Promise<{ stream: MediaStream | null; missing: string }> {
  const ask = (wanted: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(wanted);
  const video = { width: 640, height: 480 };
  const audio = { echoCancellation: true };
  try {
    return { stream: await ask({ video, audio }), missing: '' };
  } catch (error) {
    if ((error as DOMException).name === 'NotAllowedError') return { stream: null, missing: 'Your camera and microphone are blocked. Allow them in the address bar, then start again.' };
  }
  const sound = await ask({ audio }).catch(() => null);
  if (sound) return { stream: sound, missing: 'Camera missing or in use. Only your sound is on.' };
  const picture = await ask({ video }).catch(() => null);
  return picture ? { stream: picture, missing: 'No microphone found. Only your picture is on.' } : { stream: null, missing: 'No camera or microphone found. You can only watch and listen.' };
}

export const release = (stream: MediaStream | null) => stream?.getTracks().forEach((track) => track.stop());

export function connect(options: { local: MediaStream | null; iceServers: RTCIceServer[]; send(message: RtcMessage): void; onStream(stream: MediaStream): void }) {
  const peer = new RTCPeerConnection({ iceServers: options.iceServers });
  const early: RTCIceCandidateInit[] = [];
  options.local?.getTracks().forEach((track) => peer.addTrack(track, options.local!));
  // Whatever we cannot send, we still want to receive.
  for (const kind of ['audio', 'video']) if (!options.local?.getTracks().some((track) => track.kind === kind)) peer.addTransceiver(kind, { direction: 'recvonly' });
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
