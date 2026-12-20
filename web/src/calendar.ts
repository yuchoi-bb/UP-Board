import { googleAccessToken } from './firebase';

const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

/** 일정표에 그릴 일정 하나. 종일 일정은 날짜로, 시간 일정은 시각(ms)으로 둔다. */
export type CalendarEvent = {
  id: string;
  title: string;
  location: string;
  link: string | null;
} & ({ allDay: true; startDate: string; endDate: string } | { allDay: false; start: number; end: number });

type ApiEvent = {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  htmlLink?: string;
  eventType?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
};

/** 'YYYY-MM-DD'에 날수를 더한다. 시간대와 무관하게 달력 날짜로만 센다. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 어떤 시각이 그 시간대에서 며칠 몇 분인지. */
export function zonedParts(ms: number, timeZone: string): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function toEvent(item: ApiEvent): CalendarEvent | null {
  if (item.status === 'cancelled' || item.eventType === 'workingLocation') return null;
  const base = {
    id: item.id,
    title: item.summary?.trim() || '(제목 없음)',
    location: item.location?.trim() ?? '',
    link: item.htmlLink ?? null,
  };
  if (item.start?.date && item.end?.date) {
    return { ...base, allDay: true, startDate: item.start.date, endDate: item.end.date };
  }
  if (item.start?.dateTime && item.end?.dateTime) {
    return { ...base, allDay: false, start: Date.parse(item.start.dateTime), end: Date.parse(item.end.dateTime) };
  }
  return null;
}

/** 일정이 그 시간대 기준으로 from~to(포함) 사이의 날에 걸치는지. */
export function overlapsRange(event: CalendarEvent, from: string, to: string, timeZone: string): boolean {
  if (event.allDay) return event.startDate <= to && event.endDate > from;
  const start = zonedParts(event.start, timeZone).date;
  const end = zonedParts(Math.max(event.start, event.end - 1), timeZone).date;
  return start <= to && end >= from;
}

async function request(token: string, from: string, to: string): Promise<Response> {
  // 시간대 차이를 넉넉히 덮도록 앞뒤로 하루씩 더 받고, 그린 뒤 범위로 거른다.
  const params = new URLSearchParams({
    timeMin: `${addDays(from, -1)}T00:00:00Z`,
    timeMax: `${addDays(to, 2)}T00:00:00Z`,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
  });
  return fetch(`${API}?${params}`, { headers: { Authorization: `Bearer ${token}` } });
}

/** 기본 캘린더에서 from~to(포함, 'YYYY-MM-DD') 사이의 일정을 읽는다. */
export async function fetchEvents(from: string, to: string, timeZone: string): Promise<CalendarEvent[]> {
  let response = await request(await googleAccessToken(SCOPE), from, to);
  // 401은 만료된 토큰, 403은 권한 없이 받은 토큰. 한 번만 다시 받는다.
  if (response.status === 401 || response.status === 403) {
    const detail = await response.clone().json().catch(() => null);
    if (/has not been used|is disabled/.test(detail?.error?.message ?? '')) {
      throw new Error('up-wishlist 프로젝트에서 Google Calendar API가 꺼져 있습니다. Google Cloud 콘솔 → API 및 서비스 → 라이브러리에서 사용 설정해 주세요.');
    }
    response = await request(await googleAccessToken(SCOPE, true), from, to);
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(`캘린더를 읽지 못했습니다 (${response.status}). ${detail?.error?.message ?? ''}`.trim());
  }
  const data = (await response.json()) as { items?: ApiEvent[] };
  return (data.items ?? [])
    .map(toEvent)
    .filter((event): event is CalendarEvent => event !== null && overlapsRange(event, from, to, timeZone));
}
