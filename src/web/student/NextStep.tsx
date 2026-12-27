import { IconCalendar, IconCalendarDue, IconCheck, IconClock, IconDoorEnter, IconUserPlus } from '@tabler/icons-react';
import type { StudentDetail } from '../../core/types.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Pick, clock, cx, followUpTimes, span, useNow, when, whenIn } from '../ui.tsx';

type Step = { icon: typeof IconClock; tone: '' | 'soon' | 'late'; lead: string; rest: string; kind: 'desk' | 'first' | 'reply' | 'followup' | 'none' };

/** The most urgent thing owed to this student, in the same order as My day. */
function stepFor(student: StudentDetail, now: number, me: { replyMinutes: number }): Step {
  const visit = student.events.findLast((e) => e.kind === 'visit' && e.status === 'waiting');
  const waited = student.waitingSince === null ? '' : span(now - student.waitingSince);
  if (visit && student.waitingSince !== null) return { kind: 'desk', icon: IconDoorEnter, tone: now - student.waitingSince > 5 * 60_000 ? 'late' : 'soon', lead: `At reception for ${waited}`, rest: visit.meta.token ? `with token ${visit.meta.token}` : '' };
  if (student.stage === 'new' && student.firstContactDueAt !== null) {
    const late = student.firstContactDueAt < now;
    return { kind: 'first', icon: IconUserPlus, tone: late ? 'late' : 'soon', lead: late ? `First call is ${span(now - student.firstContactDueAt)} late` : `Call by ${clock(student.firstContactDueAt)}`, rest: 'New lead, nobody has spoken to them yet' };
  }
  if (student.waitingSince !== null) {
    const last = student.events.findLast((e) => e.direction === 'in');
    const about = last?.meta.topic ? ` about ${last.meta.topic}` : '';
    return { kind: 'reply', icon: IconClock, tone: now - student.waitingSince > me.replyMinutes * 60_000 ? 'late' : 'soon', lead: `Waiting ${waited} for a reply`, rest: last?.kind === 'call' ? 'after a missed call' : last?.channel ? `${CHANNEL_NAME[last.channel]}${about}` : '' };
  }
  if (student.followUpAt !== null) {
    const late = student.followUpAt < now;
    return { kind: 'followup', icon: IconCalendarDue, tone: late ? 'late' : '', lead: late ? `Follow-up is ${span(now - student.followUpAt)} late` : `Follow up ${whenIn(student.followUpAt)}`, rest: '' };
  }
  return { kind: 'none', icon: IconCalendar, tone: '', lead: '', rest: student.stage === 'enrolled' || student.stage === 'lost' ? 'Nothing left to do' : 'No next step yet' };
}

/** Why this student is on screen and the one thing to do about it, always in the same place. */
export function NextStep({ student, onChange, onMet }: { student: StudentDetail; onChange(): void; onMet(): void }) {
  const { me, toast } = useApp();
  const step = stepFor(student, useNow(), me);
  if (student.consent === 'withdrawn') return null;
  const save = async (change: object, done?: string) => {
    try {
      await api('PATCH', `/api/students/${student.id}`, change);
      if (done) toast(done);
      onChange();
    } catch (error) {
      toast((error as Failure).message, { bad: true });
    }
  };
  const times = followUpTimes();
  return (
    <div className={cx('next', step.tone, step.kind === 'followup' && 'dated')} role="group" aria-label="Next step">
      <step.icon size={18} stroke={1.9} aria-hidden />
      {step.kind === 'followup' ? (
        <>
          <b>{step.lead}</b>
          <input
            key={student.followUpNote} className="note-in" aria-label="What to do" placeholder="Add what to do" autoComplete="off" defaultValue={student.followUpNote ?? ''}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => e.target.value !== (student.followUpNote ?? '') && void save({ followUpNote: e.target.value })}
          />
          <button className="btn small" onClick={() => void save({ followUpAt: null, followUpNote: null }, 'Follow-up done')}><IconCheck size={16} aria-hidden />Done</button>
        </>
      ) : (
        <span className="what clip">{step.lead && <b>{step.lead}</b>}{step.lead && step.rest && ' · '}{step.rest}</span>
      )}
      {step.kind === 'desk' && <button className="btn small" onClick={onMet}><IconCheck size={16} aria-hidden />I have met them</button>}
      <Pick label="Follow up" className="small" icon={step.kind === 'followup' ? undefined : <IconCalendarDue size={16} stroke={1.9} aria-hidden />} value={student.followUpAt === null ? '' : 'set'} onChange={(to) => void save(to === '' ? { followUpAt: null, followUpNote: null } : { followUpAt: Number(to) })}>
        <option value="">{student.followUpAt === null ? 'Follow up' : 'No follow-up'}</option>
        {student.followUpAt !== null && <option value="set">{step.kind === 'followup' ? 'Change' : when(student.followUpAt)}</option>}
        {times.map(([label, at]) => <option key={label} value={at}>{label}</option>)}
      </Pick>
    </div>
  );
}
