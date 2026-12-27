import { LOST_REASONS } from '../../core/types.ts';
import { Dialog, firstName } from '../ui.tsx';

/** A student is never just "lost". The reason is what the office learns from. */
export function WhyLost({ name, onPick, onClose }: { name: string; onPick(reason: string): void; onClose(): void }) {
  return (
    <Dialog label="Mark as lost" onClose={onClose}>
      <div className="ask">
        <h1>Why did we lose {firstName(name)}?</h1>
        <div className="choices">{LOST_REASONS.map((reason) => <button key={reason} className="btn" onClick={() => onPick(reason)}>{reason}</button>)}</div>
        <div className="row end"><button className="btn quiet" onClick={onClose}>Cancel</button></div>
      </div>
    </Dialog>
  );
}
