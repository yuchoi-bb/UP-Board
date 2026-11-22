// Excalidraw를 불러오지 않는 주소 도우미. 캔버스 밖 화면에서도 가볍게 쓸 수 있다.

export function parseUrl(text: string): URL | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : /^(www\.|[a-z0-9-]+\.[a-z]{2,})/i.test(trimmed)
      ? `https://${trimmed}`
      : null;
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.includes('.') ? url : null;
  } catch {
    return null;
  }
}

/** 다른 사이트 안에 띄우는 것을 허락하는 곳. 나머지 사이트는 대부분 막아 두므로 링크 카드로 만든다. */
const EMBED_RULES: { test: (url: URL) => boolean; width: number; height: number }[] = [
  { test: (u) => /(^|\.)youtube\.com$/.test(u.hostname) || u.hostname === 'youtu.be', width: 560, height: 315 },
  { test: (u) => /(^|\.)vimeo\.com$/.test(u.hostname), width: 560, height: 315 },
  { test: (u) => u.hostname === 'calendar.google.com' && u.pathname.startsWith('/calendar/embed'), width: 800, height: 600 },
  { test: (u) => /(^|\.)figma\.com$/.test(u.hostname), width: 800, height: 450 },
  { test: (u) => u.hostname === 'open.spotify.com', width: 400, height: 352 },
  { test: (u) => /\.(github\.io|web\.app|firebaseapp\.com)$/.test(u.hostname), width: 800, height: 560 },
];

export function embedSize(url: URL): { width: number; height: number } | null {
  const rule = EMBED_RULES.find((candidate) => candidate.test(url));
  return rule ? { width: rule.width, height: rule.height } : null;
}

/** 구글 캘린더의 일반 화면 주소는 띄울 수 없다. 퍼가기(embed) 주소만 된다. */
export function isPlainCalendarUrl(url: URL): boolean {
  return url.hostname === 'calendar.google.com' && !url.pathname.startsWith('/calendar/embed');
}

export function calendarEmbedUrl(email: string): string {
  const params = new URLSearchParams({ src: email, ctz: 'Asia/Seoul', mode: 'WEEK' });
  return `https://calendar.google.com/calendar/embed?${params}`;
}
