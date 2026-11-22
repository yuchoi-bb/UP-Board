import { convertToExcalidrawElements, FONT_FAMILY, ROUNDNESS } from '@excalidraw/excalidraw';
import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { childrenOf, HOME_ID, type Topic, type TopicContent } from '../topics';
import { embedSize, parseUrl } from './urls';

export type Point = { x: number; y: number };

const FONT = FONT_FAMILY.Nunito;
const TABLE_FONT_SIZE = 16;
const TABLE_LINE = 22;
const MAX_TABLE_ROWS = 80;
const MAX_TABLE_COLS = 20;

const randomId = () => Math.random().toString(36).slice(2, 12);

function build(skeletons: ExcalidrawElementSkeleton[]): ExcalidrawElement[] {
  return convertToExcalidrawElements(skeletons, { regenerateIds: true });
}

function grouped(elements: ExcalidrawElement[]): ExcalidrawElement[] {
  const groupId = randomId();
  return elements.map((element) => ({ ...element, groupIds: [groupId] }));
}

// ---------- 링크 ----------

export function embedElements(url: URL, at: Point, size = embedSize(url) ?? { width: 640, height: 480 }): ExcalidrawElement[] {
  const [frame] = build([
    {
      type: 'rectangle',
      x: at.x - size.width / 2,
      y: at.y - size.height / 2,
      width: size.width,
      height: size.height,
      roughness: 0,
      strokeWidth: 1,
      strokeColor: '#868e96',
      backgroundColor: 'transparent',
    },
  ]);
  return [{ ...frame, type: 'embeddable', link: url.href } as ExcalidrawElement];
}

export function linkCardElements(url: URL, at: Point): ExcalidrawElement[] {
  const host = url.hostname.replace(/^www\./, '');
  const rest = decodeURI(url.pathname + url.search).replace(/\/$/, '');
  const detail = rest.length > 38 ? `${rest.slice(0, 37)}…` : rest;
  const width = 340;
  const height = detail ? 84 : 64;
  return build([
    {
      type: 'rectangle',
      x: at.x - width / 2,
      y: at.y - height / 2,
      width,
      height,
      strokeColor: '#1971c2',
      backgroundColor: '#e7f5ff',
      fillStyle: 'solid',
      strokeWidth: 1,
      roughness: 0,
      roundness: { type: ROUNDNESS.ADAPTIVE_RADIUS },
      link: url.href,
      label: {
        text: detail ? `${host}\n${detail}` : host,
        fontSize: 16,
        fontFamily: FONT,
        textAlign: 'left',
        verticalAlign: 'middle',
      },
    },
  ]);
}

// ---------- 토픽 ----------

export const topicLink = (id: string) => `/t/${id}`;

export function topicShapeElements(id: string, title: string, at: Point): ExcalidrawElement[] {
  const width = 280;
  const height = 150;
  return build([
    {
      type: 'rectangle',
      x: at.x - width / 2,
      y: at.y - height / 2,
      width,
      height,
      strokeColor: '#2f6f5e',
      backgroundColor: '#d3f9d8',
      fillStyle: 'solid',
      strokeWidth: 2,
      roughness: 0,
      roundness: { type: ROUNDNESS.ADAPTIVE_RADIUS },
      link: topicLink(id),
      customData: { topicId: id },
      label: { text: title, fontSize: 28, fontFamily: FONT },
    },
  ]);
}

/** 그림이 아직 없는 토픽의 첫 화면. 예전 글 내용과 링크, 하위 토픽을 캔버스에 펼쳐 놓는다. */
export function seedElements(topicId: string, content: TopicContent, topics: Topic[]): ExcalidrawElement[] {
  const elements: ExcalidrawElement[] = [];
  let y = 0;
  if (content.content.trim()) {
    const [text] = build([
      { type: 'text', x: 0, y, text: content.content.trim(), fontSize: 20, fontFamily: FONT },
    ]);
    elements.push(text);
    y += text.height + 40;
  }
  content.links.forEach((link, i) => {
    const url = parseUrl(link.url);
    if (!url) return;
    elements.push(...linkCardElements(url, { x: 170 + (i % 2) * 380, y: y + Math.floor(i / 2) * 110 + 42 }));
  });
  if (content.links.length) y += Math.ceil(content.links.length / 2) * 110 + 20;
  const children = childrenOf(topics, topicId === HOME_ID ? null : topicId);
  children.forEach((child, i) => {
    elements.push(...topicShapeElements(child.id, child.title, { x: 140 + (i % 3) * 320, y: y + Math.floor(i / 3) * 190 + 75 }));
  });
  return elements;
}

// ---------- 표 ----------

export type ParsedTable = { rows: string[][]; truncated: boolean };

function cellText(cell: HTMLTableCellElement): string {
  const holder = document.createElement('div');
  holder.innerHTML = cell.innerHTML.replace(/<br\s*\/?>/gi, '\n');
  return (holder.textContent ?? '')
    .replace(/ /g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .trim();
}

/** 엑셀·구글 시트·웹페이지에서 복사한 표. HTML 표를 먼저 보고, 없으면 탭으로 나뉜 글을 본다. */
export function parseTable(html: string, text: string): ParsedTable | null {
  let rows: string[][] = [];
  if (/<table[\s>]/i.test(html)) {
    const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
    if (table) rows = [...table.rows].map((row) => [...row.cells].map(cellText));
  }
  if (rows.length === 0 && text.includes('\t')) {
    rows = text
      .replace(/\r\n?/g, '\n')
      .replace(/\n+$/, '')
      .split('\n')
      .map((line) => line.split('\t').map((cell) => cell.trim()));
  }
  rows = rows.filter((row) => row.some((cell) => cell !== ''));
  const cols = Math.max(0, ...rows.map((row) => row.length));
  if (rows.length === 0 || (cols < 2 && rows.length < 2)) return null;
  const truncated = rows.length > MAX_TABLE_ROWS || cols > MAX_TABLE_COLS;
  const width = Math.min(cols, MAX_TABLE_COLS);
  return {
    truncated,
    rows: rows.slice(0, MAX_TABLE_ROWS).map((row) => Array.from({ length: width }, (_, i) => row[i] ?? '')),
  };
}

export function tableElements(table: ParsedTable, at: Point): ExcalidrawElement[] {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${TABLE_FONT_SIZE}px Nunito, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
  const measure = (line: string) => ctx.measureText(line).width;
  const pad = 24;
  const cols = table.rows[0].length;

  const widths = Array.from({ length: cols }, (_, c) => {
    const widest = Math.max(0, ...table.rows.flatMap((row) => row[c].split('\n').map(measure)));
    return Math.round(Math.min(360, Math.max(72, widest + pad)));
  });
  const heights = table.rows.map((row) => {
    const lines = Math.max(
      1,
      ...row.map((cell, c) =>
        cell.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(measure(line) / (widths[c] - pad))), 0),
      ),
    );
    return lines * TABLE_LINE + 18;
  });

  const totalW = widths.reduce((a, b) => a + b, 0);
  const totalH = heights.reduce((a, b) => a + b, 0);
  const left = at.x - totalW / 2;
  const top = at.y - totalH / 2;

  const skeletons: ExcalidrawElementSkeleton[] = [];
  let y = top;
  table.rows.forEach((row, r) => {
    let x = left;
    row.forEach((cell, c) => {
      skeletons.push({
        type: 'rectangle',
        x,
        y,
        width: widths[c],
        height: heights[r],
        strokeColor: '#495057',
        backgroundColor: r === 0 ? '#e9ecef' : '#ffffff',
        fillStyle: 'solid',
        strokeWidth: 1,
        roughness: 0,
        roundness: null,
        ...(cell
          ? {
              label: {
                text: cell,
                fontSize: TABLE_FONT_SIZE,
                fontFamily: FONT,
                textAlign: 'left' as const,
                verticalAlign: 'middle' as const,
              },
            }
          : {}),
      });
      x += widths[c];
    });
    y += heights[r];
  });
  return grouped(build(skeletons));
}
