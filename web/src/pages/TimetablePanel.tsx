import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api';
import { fetchEvents, isValidTimeZone, zonedParts, type CalendarEvent } from '../calendar';
import type { TimetableInput } from '../canvas/timetable';

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const ZONES = [...new Set([localZone, 'Asia/Seoul', 'Australia/Sydney', 'Asia/Tokyo', 'Europe/London', 'America/New_York'])];

function describe(event: CalendarEvent, timeZone: string): string {
  if (event.allDay) {
    const last = new Date(`${event.endDate}T00:00:00Z`);
    last.setUTCDate(last.getUTCDate() - 1);
    const end = last.toISOString().slice(5, 10).replace('-', '/');
    const start = event.startDate.slice(5).replace('-', '/');
    return start === end ? `${start} 종일` : `${start}~${end}`;
  }
  const s = zonedParts(event.start, timeZone);
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${s.date.slice(5).replace('-', '/')} ${hhmm(s.minutes)}`;
}

type Props = { onDraw: (input: TimetableInput) => void; onClose: () => void };

export default function TimetablePanel({ onDraw, onClose }: Props) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [timeZone, setTimeZone] = useState(localZone);
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rangeError = !from || !to ? null : to < from ? '끝 날짜가 시작 날짜보다 앞입니다.' : null;
  const zoneError = isValidTimeZone(timeZone) ? null : '시간대 이름이 올바르지 않습니다. 예: Australia/Sydney';

  const load = async (event: FormEvent) => {
    event.preventDefault();
    if (!from || !to || rangeError || zoneError) return;
    setLoading(true);
    setError(null);
    try {
      setEvents(await fetchEvents(from, to, timeZone));
      setSkipped(new Set());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const toggle = (id: string) => {
    const next = new Set(skipped);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSkipped(next);
  };

  return (
    <aside className="side-panel" aria-label="일정표">
      <div className="row spread">
        <h2>일정표</h2>
        <button type="button" onClick={onClose}>
          닫기
        </button>
      </div>
      <p className="muted small">구글 캘린더에서 기간의 일정을 읽어 날짜 × 시간 표로 그립니다. 처음에는 구글 로그인 창에서 캘린더 읽기를 허용해 주세요.</p>
      <form className="stack" onSubmit={load}>
        <div className="row dates">
          <label>
            시작
            <input type="date" aria-label="시작 날짜" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </label>
          <label>
            끝
            <input type="date" aria-label="끝 날짜" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
          </label>
        </div>
        <label>
          시간대 (현지 시각으로 그립니다)
          <input type="text" aria-label="시간대" list="timetable-zones" value={timeZone} onChange={(e) => setTimeZone(e.target.value.trim())} />
          <datalist id="timetable-zones">
            {ZONES.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </label>
        {(rangeError || zoneError) && <p className="notice notice-error">{rangeError ?? zoneError}</p>}
        <button type="submit" disabled={loading || !from || !to || !!rangeError || !!zoneError}>
          {loading ? '불러오는 중…' : '캘린더에서 불러오기'}
        </button>
      </form>
      {error && <p className="notice notice-error">{error}</p>}

      {events && (
        <>
          {events.length === 0 ? (
            <p className="muted small">이 기간에 일정이 없습니다. 빈 표를 그릴 수 있습니다.</p>
          ) : (
            <>
              <p className="muted small">표에 넣을 일정을 고르세요.</p>
              <ul className="timetable-events">
                {events.map((event) => (
                  <li key={event.id}>
                    <label className="arc-item">
                      <input type="checkbox" checked={!skipped.has(event.id)} onChange={() => toggle(event.id)} />
                      <span className="arc-title">{event.title}</span>
                      <span className="muted small">{describe(event, timeZone)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          <button
            type="button"
            className="primary"
            onClick={() => onDraw({ from, to, timeZone, events: events.filter((event) => !skipped.has(event.id)) })}
          >
            캔버스에 그리기
          </button>
        </>
      )}
    </aside>
  );
}
