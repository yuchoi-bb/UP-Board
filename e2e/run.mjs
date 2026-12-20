// 에뮬레이터에 붙어 전체 흐름을 확인한다.
// 준비: `npm --prefix web run build:emulator` 후 `npm run emulators`를 띄워 둔다.
// 최초 설정부터 다시 하기 위해 시작할 때 에뮬레이터 데이터를 전부 지운다.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// 전역에 설치된 Playwright도 찾을 수 있도록 require로 불러온다.
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = 'http://localhost:5000';
const SHOTS = process.env.SHOTS_DIR;
const SCALE = Number(process.env.SHOTS_SCALE ?? 1);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const PROJECT = 'demo-upboard';
const DATABASE = 'up-board';
const OWNER_UID = 'test-owner';
const AUTH_API = `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROJECT}`;

await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/${DATABASE}/documents`, {
  method: 'DELETE',
});
await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

// Supplies(Arc)가 쓰는 기본 데이터베이스. 규칙은 테스트용 흉내(e2e/supplies.rules)를 올린다.
const SUPPLIES = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
const rulesPut = await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}:securityRules`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    rules: { files: [{ content: readFileSync(new URL('./supplies.rules', import.meta.url), 'utf8') }] },
  }),
});
assert.equal(rulesPut.status, 200);

// Supplies 앱에 구글로 가입해 둔 계정 역할. UP-Board는 이 계정으로 로그인한다.
const createOwner = () =>
  fetch(`${AUTH_API}/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: OWNER_UID, email: 'owner@example.com', password: 'supplies-login' }),
  }).then((response) => assert.equal(response.status, 200));


const ADMIN = { Authorization: 'Bearer owner' };
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/${DATABASE}/documents`;
const readTopic = async (id) => {
  const response = await fetch(`${FS}/topics/${id}`, { headers: ADMIN });
  return response.status === 200 ? response.json() : null;
};
const sceneOf = async (id) => {
  const scene = (await readTopic(id))?.fields?.scene?.stringValue;
  return scene ? JSON.parse(scene).elements : null;
};
const topicIdByTitle = async (title) => {
  const { documents = [] } = await (await fetch(`${FS}/topics?pageSize=200`, { headers: ADMIN })).json();
  return documents.find((d) => d.fields.title?.stringValue === title)?.name.split('/').pop() ?? null;
};
const versionsOf = async (id) => {
  const { documents = [] } = await (await fetch(`${FS}/topics/${id}/versions?pageSize=200`, { headers: ADMIN })).json();
  return documents;
};
async function waitFor(check, label, timeout = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`시간 초과: ${label}`);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: SCALE });
const page = await context.newPage();
page.on('dialog', (dialog) => dialog.accept());
page.on('pageerror', (error) => console.error('page error:', error.message));


const canvas = () => page.locator('canvas.excalidraw__canvas.interactive');
// 캔버스가 뜬 뒤 불러온 그림을 기준으로 잡을 때까지 잠깐 기다린다
const waitCanvas = async () => {
  await canvas().waitFor();
  await page.waitForTimeout(800);
};
const waitHome = async () => {
  await page.locator('.crumb-here', { hasText: '홈' }).waitFor();
  await waitCanvas();
};
// 엑셀은 표와 함께 표를 찍은 그림도 클립보드에 넣는다
const pasteWithImage = (data) =>
  page.evaluate(async (entries) => {
    const canvasEl = document.createElement('canvas');
    canvasEl.width = 40;
    canvasEl.height = 20;
    const blob = await new Promise((resolve) => canvasEl.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) dt.setData(type, value);
    dt.items.add(new File([blob], 'cells.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);
const paste = (data) =>
  page.evaluate((entries) => {
    const dt = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) dt.setData(type, value);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);

const cdp = await context.newCDPSession(page);
await cdp.send('WebAuthn.enable');
const addAuthenticator = async () =>
  (
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
  ).authenticatorId;

const shot = async (name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};
const step = (name) => console.log(`✓ ${name}`);

let phone = await addAuthenticator();

// 최초 설정
await page.goto(BASE);
await page.getByText('처음 설정').waitFor();
await shot('01-setup');
await page.getByLabel('설정 코드').fill('test-setup-code');
await page.getByRole('button', { name: '패스키 등록하고 시작' }).click();
await page.getByText('OWNER_UID에 해당하는 계정이 없습니다').waitFor();
step('소유자 계정이 없으면 설정을 시작하지 않는다');

await createOwner();
await page.getByLabel('설정 코드').fill('wrong-code');
await page.getByRole('button', { name: '패스키 등록하고 시작' }).click();
await page.getByText('설정 코드가 올바르지 않습니다.').waitFor();
step('틀린 설정 코드는 거부된다');

await page.getByLabel('설정 코드').fill('test-setup-code');
await page.getByRole('button', { name: '패스키 등록하고 시작' }).click();
await page.getByTestId('recovery-codes').waitFor();
const codes = await page.getByTestId('recovery-codes').locator('li').allTextContents();
assert.equal(codes.length, 10);
assert.match(codes[0], /^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);
await shot('02-recovery-codes');
assert.ok(await page.getByRole('button', { name: '계속' }).isDisabled());
await page.getByLabel('안전한 곳에 저장했습니다').check();
await page.getByRole('button', { name: '계속' }).click();
await waitHome();
step('패스키 등록 → 복구 코드 10개 발급 → 로그인');

// ---------- 캔버스 ----------

await waitFor(async () => (await readTopic('home')) !== null, '홈 보드 문서');
await page.waitForTimeout(1500);
assert.equal((await readTopic('home')).fields.sceneRev?.stringValue ?? null, null);
await shot('03-home-empty');
step('첫 화면은 캔버스이고, 열기만 해서는 저장하지 않는다');

// 홈에서 토픽 만들기 → 토픽 도형이 그림에 들어간다
await page.getByRole('button', { name: '+ 토픽' }).click();
await page.getByLabel('새 토픽 이름').fill('오사카 여행');
await page.getByRole('button', { name: '만들기' }).click();
const osakaId = await waitFor(() => topicIdByTitle('오사카 여행'), '토픽 문서');
const homeScene = await waitFor(async () => {
  const elements = await sceneOf('home');
  return elements?.some((e) => e.link === `/t/${osakaId}`) ? elements : null;
}, '홈 그림에 토픽 도형 저장');
assert.ok(homeScene.some((e) => e.type === 'text' && e.text === '오사카 여행'));
step('토픽을 만들면 홈 캔버스에 링크 달린 토픽 도형이 생긴다');

// 선택된 토픽 도형 위에 마우스를 올리면 링크가 뜨고, 그 링크로 들어간다 (앱 안에서 이동)
const homeBox = await canvas().boundingBox();
// 가운데는 글자가 있으니 도형의 빈 곳(왼쪽 아래)에 올린다
await page.mouse.move(homeBox.x + homeBox.width / 2 - 100, homeBox.y + homeBox.height / 2 + 45);
await page.mouse.move(homeBox.x + homeBox.width / 2 - 105, homeBox.y + homeBox.height / 2 + 50);
await page.locator('.excalidraw-hyperlinkContainer-link').click();
await page.waitForURL(`**/t/${osakaId}`);
await waitCanvas();
await page.locator('.crumb-title', { hasText: '오사카 여행' }).waitFor();
step('토픽 도형의 링크를 누르면 그 토픽의 캔버스로 들어간다');

// 사각형 그리기
const box = await canvas().boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height / 2;
await page.mouse.click(cx + 300, cy + 200);
await page.keyboard.press('r');
await page.mouse.move(cx - 250, cy - 150);
await page.mouse.down();
await page.mouse.move(cx - 100, cy - 60, { steps: 6 });
await page.mouse.up();
await waitFor(async () => (await sceneOf(osakaId))?.some((e) => e.type === 'rectangle'), '사각형 저장');
await page.keyboard.press('Escape');
step('도형을 그리면 자동 저장된다');

// 표 붙여넣기
await page.mouse.move(cx + 150, cy - 120);
await pasteWithImage({
  'text/html': '<table><tr><td>날짜</td><td>장소</td></tr><tr><td>1일차</td><td>도톤보리<br>신사이바시</td></tr></table>',
  'text/plain': '날짜\t장소\n1일차\t도톤보리',
});
const tableScene = await waitFor(async () => {
  const elements = await sceneOf(osakaId);
  const cells = elements?.filter((e) => e.type === 'rectangle' && e.groupIds.length === 1) ?? [];
  return cells.length === 4 ? elements : null;
}, '표 저장');
const cells = tableScene.filter((e) => e.type === 'rectangle' && e.groupIds.length === 1);
assert.equal(new Set(cells.map((e) => e.groupIds[0])).size, 1);
assert.ok(tableScene.some((e) => e.type === 'text' && e.text.replace(/\n/g, ' ').includes('도톤보리')));
assert.ok(!tableScene.some((e) => e.type === 'image'));
step('복사한 표(그림이 같이 들어 있어도)를 붙여넣으면 한 묶음의 벡터 표가 된다');

// 링크와 유튜브 붙여넣기
await page.mouse.move(cx - 200, cy + 120);
await paste({ 'text/plain': 'example.com/supplies' });
await page.mouse.move(cx + 200, cy + 150);
await paste({ 'text/plain': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
await page.mouse.move(cx - 300, cy + 250);
await paste({ 'text/plain': 'https://calendar.google.com/calendar/u/0/r' });
await page.locator('.Toast').getByText(/캘린더 일반 주소/).waitFor();
const linkScene = await waitFor(async () => {
  const elements = await sceneOf(osakaId);
  const ok =
    elements?.some((e) => e.type === 'rectangle' && e.link === 'https://example.com/supplies') &&
    elements.some((e) => e.type === 'embeddable' && e.link.includes('youtube.com')) &&
    elements.some((e) => e.type === 'rectangle' && e.link?.startsWith('https://calendar.google.com/calendar/u/0'));
  return ok ? elements : null;
}, '링크 카드와 유튜브 저장');
void linkScene;
step('주소를 붙여넣으면 유튜브는 화면으로, 나머지는 링크 카드로 들어간다');

// 내 캘린더
await page.getByRole('button', { name: '캘린더' }).click();
await waitFor(async () => {
  const elements = await sceneOf(osakaId);
  return elements?.some(
    (e) => e.type === 'embeddable' && e.link.startsWith('https://calendar.google.com/calendar/embed?src=owner%40example.com'),
  );
}, '캘린더 저장');
step('"캘린더" 버튼은 로그인 계정의 구글 캘린더를 띄운다');

// 사진 붙여넣기 → 사진은 따로 저장된다 (캔버스를 한 번 눌러 초점을 둔 뒤)
await page.mouse.click(cx + 320, cy - 220);
await page.mouse.move(cx + 322, cy - 218);
await page.evaluate(async () => {
  const canvasEl = document.createElement('canvas');
  canvasEl.width = 120;
  canvasEl.height = 80;
  const ctx = canvasEl.getContext('2d');
  ctx.fillStyle = '#e8590c';
  ctx.fillRect(0, 0, 120, 80);
  const blob = await new Promise((resolve) => canvasEl.toBlob(resolve, 'image/png'));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'photo.png', { type: 'image/png' }));
  document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
});
const fileId = await waitFor(async () => (await sceneOf(osakaId))?.find((e) => e.type === 'image' && e.fileId)?.fileId, '사진 요소 저장');
await waitFor(async () => (await fetch(`${FS}/topics/${osakaId}/files/${fileId}`, { headers: ADMIN })).status === 200, '사진 파일 저장');
step('사진을 붙여넣으면 그림과 따로 저장된다');

// 휠: 확대 / 이동
const zoomText = () => page.locator('.reset-zoom-button').innerText();
await page.keyboard.press('Escape');
const before = parseInt(await zoomText(), 10);
await page.mouse.move(cx + 380, cy + 300);
await page.mouse.wheel(0, -400);
await waitFor(async () => parseInt(await zoomText(), 10) > before, '휠로 확대');
await page.getByRole('button', { name: '휠: 확대' }).click();
const zoomed = parseInt(await zoomText(), 10);
await page.mouse.move(cx + 380, cy + 300);
await page.mouse.wheel(0, -400);
await page.waitForTimeout(300);
assert.equal(parseInt(await zoomText(), 10), zoomed);
await page.getByRole('button', { name: '휠: 이동' }).click();
await page.locator('.reset-zoom-button').click();
step('휠은 기본으로 확대, 버튼으로 이동으로 바꿀 수 있다');

// 새로고침해도 그대로, 열기만 해서는 저장하지 않는다
await page.waitForTimeout(1200);
const revBefore = (await readTopic(osakaId)).fields.sceneRev.stringValue;
await page.reload();
await waitCanvas();
await page.waitForTimeout(1500);
assert.equal((await readTopic(osakaId)).fields.sceneRev.stringValue, revBefore);
await shot('04-topic-canvas');
step('다시 열어도 그림이 그대로이고, 저장이 일어나지 않는다');

// 보기 모드
await page.getByRole('button', { name: '보기', exact: true }).click();
await page.locator('.App-toolbar').waitFor({ state: 'detached' });
await page.waitForTimeout(800);
assert.notEqual(await zoomText(), '100%');
await shot('05-view-mode');
await page.getByRole('button', { name: '편집', exact: true }).click();
await page.locator('.App-toolbar').waitFor();
step('보기 모드는 도구 없이 전체를 보여준다');

// ---------- 일정표 (구글 캘린더) ----------

// 구글 캘린더 응답은 가짜로 돌려준다. 에뮬레이터에서는 구글 로그인 창 없이 토큰을 받은 셈 친다.
let calendarQuery = null;
await page.route('https://www.googleapis.com/calendar/v3/**', (route) => {
  calendarQuery = new URL(route.request().url()).searchParams;
  route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      items: [
        {
          id: 'stay',
          summary: '호텔 A',
          htmlLink: 'https://calendar.google.com/event?eid=stay',
          start: { date: '2030-03-01' },
          end: { date: '2030-03-03' },
        },
        {
          id: 'out',
          summary: '가는 비행기',
          start: { dateTime: '2030-03-01T09:00:00+09:00' },
          end: { dateTime: '2030-03-01T11:30:00+09:00' },
        },
        {
          id: 'night',
          summary: '야간 열차',
          start: { dateTime: '2030-03-02T22:00:00+09:00' },
          end: { dateTime: '2030-03-03T06:00:00+09:00' },
        },
        { id: 'noise', summary: '정기 회의', start: { dateTime: '2030-03-02T10:00:00+09:00' }, end: { dateTime: '2030-03-02T11:00:00+09:00' } },
        { id: 'later', summary: '범위 밖', start: { dateTime: '2030-03-09T10:00:00+09:00' }, end: { dateTime: '2030-03-09T11:00:00+09:00' } },
      ],
    }),
  });
});
await page.getByRole('button', { name: '일정표' }).click();
await page.getByLabel('시작 날짜').fill('2030-03-01');
await page.getByLabel('끝 날짜').fill('2030-03-03');
await page.getByLabel('시간대').fill('Asia/Seoul');
await page.getByRole('button', { name: '캘린더에서 불러오기' }).click();
await page.locator('.timetable-events li').first().waitFor();
assert.equal(calendarQuery.get('singleEvents'), 'true');
assert.equal(await page.locator('.timetable-events li').count(), 4, '범위 밖 일정은 목록에 없다');
await page.locator('.timetable-events li', { hasText: '정기 회의' }).getByRole('checkbox').uncheck();
await shot('11-timetable-panel');
await page.getByRole('button', { name: '캔버스에 그리기' }).click();
const timetableScene = await waitFor(async () => {
  const elements = await sceneOf(osakaId);
  return elements?.some((e) => e.type === 'text' && e.text.includes('가는 비행기')) ? elements : null;
}, '일정표 저장');
const texts = timetableScene.filter((e) => e.type === 'text' && !e.isDeleted).map((e) => e.text.replace(/\n/g, ' '));
assert.ok(texts.some((t) => t.includes('09:00–11:30') && t.includes('가는 비행기')));
assert.ok(texts.some((t) => t.includes('22:00 →') && t.includes('야간 열차')), '자정을 넘는 일정의 첫날');
assert.ok(texts.some((t) => t.includes('→ 06:00') && t.includes('야간 열차')), '자정을 넘는 일정의 다음 날');
assert.ok(texts.some((t) => t.includes('3/1 (금)')));
assert.ok(!texts.some((t) => t.includes('정기 회의')), '고르지 않은 일정은 그리지 않는다');
const stayBar = timetableScene.find((e) => e.type === 'rectangle' && e.link === 'https://calendar.google.com/event?eid=stay');
assert.ok(stayBar, '종일 일정은 캘린더 링크가 달린 띠');
const dayHeader = timetableScene.find((e) => e.type === 'rectangle' && timetableScene.some((t) => t.containerId === e.id && t.text === '3/1 (금)'));
assert.ok(stayBar.width > dayHeader.width * 1.9 && stayBar.width < dayHeader.width * 2, '2박 숙소는 두 칸에 걸친다');
assert.equal(new Set(timetableScene.filter((e) => e.groupIds.length && stayBar.groupIds.includes(e.groupIds[0])).map((e) => e.groupIds[0])).size, 1);
await page.waitForTimeout(600);
await shot('12-timetable');
await page.unroute('https://www.googleapis.com/calendar/v3/**');
step('일정표: 구글 캘린더의 기간 일정을 골라 날짜 × 시간 표로 그린다 (종일 띠, 자정 넘는 일정 나눔)');

// ---------- Arc 준비물 ----------

const fsValue = (value) => {
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(fsValue) } };
  if (typeof value === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fsValue(v)])) } };
  return { stringValue: value };
};
const putArcItem = (id, item) =>
  fetch(`${SUPPLIES}/users/${OWNER_UID}/wishlist_items/${id}`, {
    method: 'PATCH',
    headers: { ...ADMIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(item).map(([k, v]) => [k, fsValue(v)])) }),
  }).then((response) => assert.equal(response.status, 200));
const readArcItem = async (id) => (await (await fetch(`${SUPPLIES}/users/${OWNER_UID}/wishlist_items/${id}`, { headers: ADMIN })).json()).fields;
const arcItem = (title, major, minor, subItems = [], extra = {}) => ({
  title,
  memo: null,
  subItems: subItems.map((t) => ({ title: t, done: false, endDate: null, linkedItemId: null })),
  majorCategory: major,
  minorCategory: minor,
  startedAt: 0,
  endDate: null,
  isDone: false,
  priority: 2,
  position: 0,
  ownerUid: '',
  members: [],
  ...extra,
});
await putArcItem('bag', arcItem('짐 싸기', '여행', '오사카', ['여권', '충전기', '우산']));
await putArcItem('money', arcItem('환전', '여행', '오사카'));
await putArcItem('other', arcItem('다른 여행 준비', '여행', '제주'));
await putArcItem('work', arcItem('보고서', '업무', null));

await page.getByRole('button', { name: '준비물' }).click();
await page.getByLabel('대분류').selectOption('여행');
await page.getByLabel('소분류').selectOption('오사카');
await page.getByRole('button', { name: '연결 (2개)' }).click();
await waitFor(async () => (await readTopic(osakaId)).fields.arcLink?.mapValue?.fields?.minor?.stringValue === '오사카', '연결 저장');
const panel = page.getByRole('complementary', { name: '준비물' });
await panel.getByText('충전기').waitFor();
assert.equal(await panel.getByText('다른 여행 준비').count(), 0);
assert.equal(await panel.getByText('보고서').count(), 0);
await panel.getByRole('heading', { name: '준비물 0/4' }).waitFor();
step('Arc 분류를 토픽에 연결하면 그 분류의 할 일만 준비물로 보인다');

await panel.locator('li', { hasText: '충전기' }).last().getByRole('checkbox').click();
await waitFor(async () => (await readArcItem('bag')).subItems.arrayValue.values[1].mapValue.fields.done.booleanValue === true, '세부항목 체크 저장');
const bag = await readArcItem('bag');
assert.deepEqual(Object.keys(bag.subItems.arrayValue.values[1].mapValue.fields).sort(), ['done', 'endDate', 'linkedItemId', 'title']);
assert.equal(bag.subItems.arrayValue.values[0].mapValue.fields.done.booleanValue, false);
assert.equal(bag.isDone.booleanValue, false);
await panel.locator('li', { hasText: '환전' }).getByRole('checkbox').click();
await waitFor(async () => (await readArcItem('money')).isDone.booleanValue === true, '할 일 체크 저장');
await panel.getByRole('heading', { name: '준비물 2/4' }).waitFor();
step('준비물을 체크하면 Arc 데이터에 Arc와 같은 모양으로 저장된다');

await putArcItem('adapter', arcItem('멀티 어댑터 사기', '여행', '오사카'));
await panel.getByText('멀티 어댑터 사기').waitFor();
step('Arc에서 같은 분류에 할 일을 추가하면 바로 나타난다');

await page.reload();
await waitCanvas();
await page.getByRole('complementary', { name: '준비물' }).getByText('멀티 어댑터 사기').waitFor();
await shot('13-arc-panel');
step('Arc에 연결된 토픽은 준비물을 펼친 채로 열린다');

// 이름 바꾸기
await page.locator('.crumb-title').click();
await page.getByLabel('토픽 이름').fill('오사카 3박');
await page.keyboard.press('Enter');
await page.locator('.crumb-title', { hasText: '오사카 3박' }).waitFor();
step('토픽 이름 바꾸기');

// 이력 → 처음 상태로 복원
await page.getByRole('button', { name: '이력' }).click();
await page.locator('.history-entry').first().waitFor();
const versionCount = (await versionsOf(osakaId)).length;
assert.ok(versionCount >= 2, `이력 ${versionCount}개`);
await page.locator('.history-entry').last().click();
await page.getByText('빈 그림').waitFor();
await page.locator('.history-entry').first().click();
await page.locator('.history-svg svg').waitFor();
await shot('06-history');
await page.locator('.history-entry').last().click();
await page.getByRole('button', { name: '이 버전으로 복원' }).click();
await waitFor(async () => (await readTopic(osakaId)).fields.scene?.nullValue === null, '빈 그림으로 복원');
await page.locator('.history-current').getByText(/복원/).waitFor();
assert.equal((await versionsOf(osakaId)).length, versionCount + 1);
await page.getByRole('button', { name: '닫기' }).click();
step('이력 미리보기와 복원 (복원 직전 상태도 이력에 남는다)');

// 하위 토픽, 목록, 휴지통
await page.getByRole('button', { name: '+ 토픽' }).click();
await page.getByLabel('새 토픽 이름').fill('맛집');
await page.getByRole('button', { name: '만들기' }).click();
const foodId = await waitFor(() => topicIdByTitle('맛집'), '하위 토픽');
assert.equal((await readTopic(foodId)).fields.parentId.stringValue, osakaId);
await page.goto(`${BASE}/topics`);
await page.locator('.tree .tree').getByRole('link', { name: '맛집' }).waitFor();
await page.goto(`${BASE}/t/${foodId}`);
await waitCanvas();
await page.getByRole('button', { name: '휴지통으로' }).click();
await page.waitForURL(`**/t/${osakaId}`);
await waitFor(async () => (await readTopic(foodId)).fields.deletedAt?.timestampValue, '휴지통 표시 저장');
await page.goto(`${BASE}/trash`);
await page.getByText('맛집').waitFor();
await page.getByRole('button', { name: '되살리기' }).click();
await page.getByText('휴지통이 비어 있습니다.').waitFor();
step('하위 토픽, 모든 토픽 목록, 휴지통으로 보내고 되살리기');

// 폰 화면은 보기 모드로 열린다
await page.evaluate(() => localStorage.removeItem('upboard:mode'));
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE}/t/${osakaId}`);
await waitCanvas();
assert.equal(await page.getByRole('button', { name: '보기', exact: true }).getAttribute('aria-pressed'), 'true');
await shot('07-phone');
await page.setViewportSize({ width: 1280, height: 800 });
step('폰 크기에서는 보기 모드로 열린다');

// 로그아웃 → 지문 로그인
await page.goto(`${BASE}/settings`);
await page.getByText('계정에 동기화됨').or(page.getByText('이 기기 전용')).waitFor();
await shot('09-settings');
await page.getByRole('button', { name: '로그아웃', exact: true }).click();
await page.getByRole('button', { name: '지문으로 로그인' }).waitFor();
await shot('10-login');
await page.getByRole('button', { name: '지문으로 로그인' }).click();
await page.getByRole('heading', { name: '설정' }).waitFor();
await page.goto(BASE);
await waitHome();
await shot('08-home');
step('로그아웃 후 지문으로 다시 로그인');

// 폰 분실 시나리오: 복구 코드로 로그인 → 새 패스키 → 옛 패스키 삭제
await page.goto(`${BASE}/settings`);
await page.getByRole('button', { name: '로그아웃', exact: true }).click();
await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: phone });
await page.getByRole('button', { name: /복구 코드로 로그인/ }).click();
await page.getByLabel('복구 코드').fill('AAAAA-AAAAA-AAAAA-AAAAA');
await page.getByRole('button', { name: '로그인', exact: true }).click();
await page.getByText('복구 코드가 올바르지 않거나').waitFor();
await page.getByLabel('복구 코드').fill(codes[3].toLowerCase());
await page.getByRole('button', { name: '로그인', exact: true }).click();
await page.getByText('복구 코드로 로그인했습니다.').waitFor();
await page.getByText('남은 코드 9개').waitFor();
step('복구 코드로 로그인 (틀린 코드는 거부, 소문자 입력 허용)');

phone = await addAuthenticator();
await page.getByRole('button', { name: '이 기기에 패스키 추가' }).click();
await page.getByText('패스키를 추가했습니다.').waitFor();
assert.equal(await page.locator('.passkeys li').count(), 2);
await page.locator('.passkeys li').first().getByRole('button', { name: '삭제' }).click();
await page.waitForFunction(() => document.querySelectorAll('.passkeys li').length === 1);
assert.ok(await page.locator('.passkeys li').getByRole('button', { name: '삭제' }).isDisabled());
await page.getByRole('button', { name: '모든 기기에서 로그아웃' }).click();
await page.getByText('다른 기기의 로그인을 모두 끊었습니다.').waitFor();
step('새 패스키 추가, 옛 패스키 삭제, 마지막 패스키는 삭제 불가, 전체 로그아웃');

await page.getByRole('button', { name: '로그아웃', exact: true }).click();
await page.getByRole('button', { name: '지문으로 로그인' }).click();
await page.getByRole('heading', { name: '설정' }).waitFor();
await page.goto(BASE);
await waitHome();
step('새 패스키로 로그인');

// 이미 쓴 복구 코드는 다시 못 쓴다
const reuse = await page.request.post(`${BASE}/api/recovery/login`, { data: { code: codes[3] } });
assert.equal(reuse.status(), 401);
// 설정이 끝난 뒤에는 설정 코드를 알아도 새로 등록할 수 없다
const resetup = await page.request.post(`${BASE}/api/setup/options`, { data: { setupCode: 'test-setup-code' } });
assert.equal(resetup.status(), 409);
step('쓴 복구 코드 재사용 불가, 설정 완료 후 재설정 불가');

const users = await fetch(`${AUTH_API}/accounts:query`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
  body: JSON.stringify({ returnUserInfo: true }),
}).then((response) => response.json());
assert.deepEqual(
  users.userInfo.map((user) => user.localId),
  [OWNER_UID],
);
step('여러 번 로그인해도 사용자는 Supplies 계정 하나뿐이다');

// Supplies에서 구글로 로그인한 세션 흉내: 같은 계정이지만 패스키를 거치지 않았다.
const suppliesLogin = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'owner@example.com', password: 'supplies-login', returnSecureToken: true }),
}).then((response) => response.json());
assert.equal(suppliesLogin.localId, OWNER_UID);
const suppliesApi = await page.request.get(`${BASE}/api/security`, {
  headers: { Authorization: `Bearer ${suppliesLogin.idToken}` },
});
assert.equal(suppliesApi.status(), 403);
step('같은 계정이라도 패스키 없이 들어온 세션은 API에서 막힌다');

// Firestore 규칙
const unsigned = (uid, claims = {}) => {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: 'https://securetoken.google.com/demo-upboard',
    aud: 'demo-upboard',
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { identities: {}, sign_in_provider: 'custom' },
    ...claims,
  };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(payload)}.`;
};
const firestore = (path, uid, claims) =>
  fetch(`http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/${DATABASE}/documents/${path}`, {
    headers: uid ? { Authorization: `Bearer ${unsigned(uid, claims)}` } : {},
  }).then((response) => response.status);
const owner = { upboard: true };
assert.equal(await firestore('topics', OWNER_UID, owner), 200);
assert.equal(await firestore('topics', null), 403);
assert.equal(await firestore('topics', OWNER_UID), 403);
assert.equal(await firestore('topics', 'someone-else'), 403);
assert.equal(await firestore('topics/home/files', OWNER_UID, owner), 200);
assert.equal(await firestore('topics/home/files', OWNER_UID), 403);
assert.equal(await firestore('authCredentials', OWNER_UID, owner), 403);
assert.equal(await firestore('auth/recovery', OWNER_UID, owner), 403);
step('Firestore 규칙: 패스키로 들어온 세션만 토픽 접근, 인증 데이터는 누구도 직접 접근 불가');

await browser.close();
console.log('\n전체 통과');
