import { convertToExcalidrawElements, FONT_FAMILY } from '@excalidraw/excalidraw';
import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { addDays, zonedParts, type CalendarEvent } from '../calendar';
import type { Point } from './elements';

export type TimetableInput = { from: string; to: string; timeZone: string; events: CalendarEvent[] };

const FONT = FONT_FAMILY.Nunito;
const TIME_COL = 64;
const DAY_COL = 180;
const HEADER = 48;
const LANE = 30;
const HOUR = 48;
const MIN_BOX = 28;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** 일정마다 다른 색. [테두리, 배경] */
const COLORS: [string, string][] = [
  ['#1971c2', '#d0ebff'],
  ['#2f9e44', '#d3f9d8'],
  ['#e8590c', '#ffe8cc'],
  ['#9c36b5', '#f3d9fa'],
  ['#c2255c', '#ffdeeb'],
  ['#0c8599', '#c5f6fa'],
  ['#5f3dc4', '#e5dbff'],
];

function colorFor(title: string): [string, string] {
  let hash = 0;
  for (const ch of title) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${WEEKDAYS[d.getUTCDay()]})`;
}

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to && days.length < 31; day = addDays(day, 1)) days.push(day);
  return days;
}

/** 겹치지 않게 줄(lane)을 나눈다. 반환값은 각 항목의 줄 번호와 전체 줄 수. */
function assignLanes(spans: { start: number; end: number }[]): { lanes: number[]; count: number } {
  const order = spans.map((_, i) => i).sort((a, b) => spans[a].start - spans[b].start || spans[b].end - spans[a].end);
  const laneEnds: number[] = [];
  const lanes = new Array<number>(spans.length);
  for (const i of order) {
    let lane = laneEnds.findIndex((end) => end <= spans[i].start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = spans[i].end;
    lanes[i] = lane;
  }
  return { lanes, count: laneEnds.length };
}

type Segment = { event: CalendarEvent; day: number; start: number; end: number; first: boolean; last: boolean };

/** 시간 일정을 그 시간대의 날짜별 조각으로 자른다. 자정을 넘는 비행편은 두 칸에 걸친다. */
function timedSegments(events: CalendarEvent[], days: string[], timeZone: string): Segment[] {
  const segments: Segment[] = [];
  for (const event of events) {
    if (event.allDay) continue;
    const s = zonedParts(event.start, timeZone);
    const e = zonedParts(Math.max(event.end, event.start), timeZone);
    days.forEach((day, index) => {
      if (day < s.date || day > e.date) return;
      const start = day === s.date ? s.minutes : 0;
      const end = day === e.date ? e.minutes : 24 * 60;
      if (end <= start && !(event.end === event.start && day === s.date)) return;
      segments.push({ event, day: index, start, end: Math.max(end, start), first: day === s.date, last: day === e.date });
    });
  }
  return segments;
}

function boxText(segment: Segment): string {
  const { event } = segment;
  if (event.allDay) return event.title;
  const from = segment.first ? clock(segment.start) : '';
  const to = segment.last ? clock(segment.end) : '';
  const time = from && to ? `${from}–${to}` : from ? `${from} →` : to ? `→ ${to}` : '';
  return time ? `${time}\n${event.title}` : event.title;
}

/** 날짜 × 시간 칸으로 된 일정표. 종일 일정(숙소 등)은 위쪽 띠에, 시간 일정은 칸 안에 그린다. 한 묶음이다. */
export function timetableElements({ from, to, timeZone, events }: TimetableInput, at: Point): ExcalidrawElement[] {
  const days = daysBetween(from, to);
  const segments = timedSegments(events, days, timeZone);
  // 표의 시간 범위는 일정이 실제로 시작·끝나는 시각으로 정한다. 자정을 넘어 이어지는 조각(00:00~)까지
  // 넣으면 밤 비행기 하나 때문에 표가 늘 0시부터 시작하므로, 이어지는 조각은 범위 안으로 잘라 그린다.
  const startHour = Math.min(8, ...segments.filter((s) => s.first).map((s) => Math.floor(s.start / 60)));
  const endHour = Math.min(24, Math.max(22, ...segments.filter((s) => s.last).map((s) => Math.ceil(s.end / 60))));
  const clamp = (minutes: number) => Math.min(endHour * 60, Math.max(startHour * 60, minutes));

  // 종일 일정: 표에 보이는 날 범위로 자른다.
  const allDay = events
    .filter((event): event is Extract<CalendarEvent, { allDay: true }> => event.allDay)
    .map((event) => {
      // endDate는 마지막 날의 다음 날이다(구글 캘린더 방식).
      const start = days.indexOf(event.startDate < from ? from : event.startDate);
      const end = days.indexOf(event.endDate);
      return { event, start, end: end === -1 ? days.length : end };
    })
    .filter((bar) => bar.start !== -1)
    .filter((bar) => bar.end > bar.start);
  const allDayLanes = assignLanes(allDay);
  const bandHeight = Math.max(1, allDayLanes.count) * LANE + 8;

  const width = TIME_COL + days.length * DAY_COL;
  const gridTop = HEADER + bandHeight;
  const height = gridTop + (endHour - startHour) * HOUR;
  const left = at.x - width / 2;
  const top = at.y - height / 2;
  const skeletons: ExcalidrawElementSkeleton[] = [];

  skeletons.push({
    type: 'text',
    x: left,
    y: top - 44,
    text: `${dayLabel(from)} ~ ${dayLabel(to)} 일정 · ${timeZone}`,
    fontSize: 24,
    fontFamily: FONT,
  });

  // 바탕과 날짜 머리
  skeletons.push({
    type: 'rectangle',
    x: left,
    y: top,
    width,
    height,
    strokeColor: '#495057',
    backgroundColor: '#ffffff',
    fillStyle: 'solid',
    strokeWidth: 1,
    roughness: 0,
    roundness: null,
  });
  days.forEach((day, i) => {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    skeletons.push({
      type: 'rectangle',
      x: left + TIME_COL + i * DAY_COL,
      y: top,
      width: DAY_COL,
      height: HEADER,
      strokeColor: '#495057',
      backgroundColor: weekday === 0 ? '#ffe3e3' : weekday === 6 ? '#e7f5ff' : '#f1f3f5',
      fillStyle: 'solid',
      strokeWidth: 1,
      roughness: 0,
      roundness: null,
      label: { text: dayLabel(day), fontSize: 18, fontFamily: FONT },
    });
  });
  skeletons.push({
    type: 'text',
    x: left + 10,
    y: top + HEADER + bandHeight / 2 - 10,
    text: '종일',
    fontSize: 14,
    fontFamily: FONT,
    strokeColor: '#868e96',
  });

  // 시간 줄과 날짜 칸 경계
  for (let hour = startHour; hour <= endHour; hour++) {
    const y = top + gridTop + (hour - startHour) * HOUR;
    skeletons.push({
      type: 'line',
      x: left,
      y,
      points: [
        [0, 0],
        [width, 0],
      ],
      strokeColor: hour === startHour ? '#495057' : '#dee2e6',
      strokeWidth: 1,
      roughness: 0,
    });
    if (hour < endHour) {
      skeletons.push({
        type: 'text',
        x: left + 10,
        y: y + 4,
        text: `${pad(hour % 24)}:00`,
        fontSize: 14,
        fontFamily: FONT,
        strokeColor: '#868e96',
      });
    }
  }
  for (let i = 0; i <= days.length; i++) {
    skeletons.push({
      type: 'line',
      x: left + TIME_COL + i * DAY_COL,
      y: top + HEADER,
      points: [
        [0, 0],
        [0, height - HEADER],
      ],
      strokeColor: '#adb5bd',
      strokeWidth: 1,
      roughness: 0,
    });
  }

  // 종일 일정 띠
  allDay.forEach((bar, i) => {
    const [stroke, fill] = colorFor(bar.event.title);
    skeletons.push({
      type: 'rectangle',
      x: left + TIME_COL + bar.start * DAY_COL + 4,
      y: top + HEADER + 4 + allDayLanes.lanes[i] * LANE,
      width: (bar.end - bar.start) * DAY_COL - 8,
      height: LANE - 4,
      strokeColor: stroke,
      backgroundColor: fill,
      fillStyle: 'solid',
      strokeWidth: 1,
      roughness: 0,
      roundness: null,
      ...(bar.event.link ? { link: bar.event.link } : {}),
      label: { text: bar.event.title, fontSize: 14, fontFamily: FONT },
    });
  });

  // 시간 일정. 같은 날 겹치는 것은 칸을 나눠 쓴다.
  days.forEach((_, dayIndex) => {
    const today = segments.filter((segment) => segment.day === dayIndex);
    const spans = today.map((s) => ({ start: clamp(s.start), end: clamp(s.end) }));
    const { lanes, count } = assignLanes(spans.map((s) => ({ start: s.start, end: Math.max(s.end, s.start + 30) })));
    const laneWidth = (DAY_COL - 8) / Math.max(1, count);
    today.forEach((segment, i) => {
      const [stroke, fill] = colorFor(segment.event.title);
      const span = spans[i];
      const y = Math.min(top + height - MIN_BOX, top + gridTop + ((span.start - startHour * 60) / 60) * HOUR);
      skeletons.push({
        type: 'rectangle',
        x: left + TIME_COL + dayIndex * DAY_COL + 4 + lanes[i] * laneWidth,
        y,
        width: laneWidth - 2,
        height: Math.max(MIN_BOX, ((span.end - span.start) / 60) * HOUR),
        strokeColor: stroke,
        backgroundColor: fill,
        fillStyle: 'solid',
        strokeWidth: 1,
        roughness: 0,
        roundness: null,
        ...(segment.event.link ? { link: segment.event.link } : {}),
        label: { text: boxText(segment), fontSize: 13, fontFamily: FONT, verticalAlign: 'top' },
      });
    });
  });

  const groupId = Math.random().toString(36).slice(2, 12);
  return convertToExcalidrawElements(skeletons, { regenerateIds: true }).map((element) => ({
    ...element,
    groupIds: [groupId],
  }));
}
