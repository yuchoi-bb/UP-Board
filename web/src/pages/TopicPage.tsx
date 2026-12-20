import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTopics } from '../App';
import type { BoardHandle } from '../canvas/Board';
import { calendarEmbedUrl } from '../canvas/urls';
import { auth } from '../firebase';
import {
  createTopic,
  ensureHome,
  HOME_ID,
  pathTo,
  randomRev,
  renameTopic,
  restoreVersion,
  trashTopic,
  untrashTopic,
  type Version,
} from '../topics';

const Board = lazy(() => import('../canvas/Board'));
const History = lazy(() => import('../canvas/History'));
const ArcPanel = lazy(() => import('./ArcPanel'));
const TimetablePanel = lazy(() => import('./TimetablePanel'));

type Mode = 'edit' | 'view';
/** 캔버스 오른쪽에 한 번에 하나만 띄운다. */
type Panel = 'history' | 'arc' | 'timetable' | null;

function readPref<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const value = localStorage.getItem(key) as T | null;
    return value && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 저장할 수 없는 브라우저에서는 이번 방문 동안만 유지된다.
  }
}

export function TopicPage() {
  const { id = HOME_ID } = useParams();
  const { topics, loaded } = useTopics();
  const navigate = useNavigate();
  const boardRef = useRef<BoardHandle>(null);

  const [mode, setMode] = useState<Mode>(() =>
    readPref<Mode>('upboard:mode', window.innerWidth < 720 ? 'view' : 'edit', ['edit', 'view']),
  );
  const [wheel, setWheel] = useState(() => readPref('upboard:wheel', 'zoom', ['zoom', 'pan'] as const));
  const [panel, setPanel] = useState<Panel>(null);
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [mountKey, setMountKey] = useState(0);
  const [pendingRev, setPendingRev] = useState<string | null>(null);

  const topic = topics.find((candidate) => candidate.id === id);

  useEffect(() => {
    if (loaded && !topic && id === HOME_ID) ensureHome();
  }, [loaded, topic, id]);

  // 복원한 내용이 화면의 토픽 상태에 반영된 뒤에 캔버스를 새로 띄운다.
  useEffect(() => {
    if (pendingRev && topic?.sceneRev === pendingRev) {
      setPendingRev(null);
      setMountKey((key) => key + 1);
    }
  }, [pendingRev, topic?.sceneRev]);

  // Arc에 연결된 토픽은 넓은 화면에서 준비물을 펼쳐서 연다.
  useEffect(() => {
    setPanel(topic?.arcLink && window.innerWidth >= 720 ? 'arc' : null);
    setRenaming(false);
    setCreating(false);
    // 토픽이 바뀔 때만 정한다. 연결을 바꿀 때마다 패널이 열리고 닫히면 안 된다.
  }, [id, loaded]);

  if (!loaded || (!topic && id === HOME_ID)) return <p className="splash">불러오는 중…</p>;
  if (!topic) return <p className="empty">없는 토픽입니다.</p>;

  const isHome = topic.id === HOME_ID;
  const path = isHome ? [] : pathTo(topics, topic.id);
  const parent = path.length > 1 ? path[path.length - 2] : null;
  const editable = mode === 'edit' && !topic.deletedAt;

  const togglePanel = (next: Exclude<Panel, null>) => setPanel(panel === next ? null : next);

  const changeMode = (next: Mode) => {
    setMode(next);
    writePref('upboard:mode', next);
  };

  const toggleWheel = () => {
    const next = wheel === 'zoom' ? 'pan' : 'zoom';
    setWheel(next);
    writePref('upboard:wheel', next);
  };

  const submitTitle = (event: FormEvent) => {
    event.preventDefault();
    const title = draftTitle.trim();
    if (title && title !== topic.title) renameTopic(topic, title);
    setRenaming(false);
  };

  const submitNewTopic = (event: FormEvent) => {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const childId = createTopic(isHome ? null : topic.id, title);
    boardRef.current?.insertTopic(childId, title);
    setCreating(false);
    setNewTitle('');
  };

  const addCalendar = () => {
    const email = auth.currentUser?.email;
    if (!email) {
      setNotice('이 계정의 구글 메일 주소를 알 수 없습니다. 구글 캘린더 설정의 "캘린더 통합 → 퍼가기" 주소를 붙여넣어 주세요.');
      return;
    }
    boardRef.current?.insertEmbed(calendarEmbedUrl(email));
    setNotice('캘린더를 넣었습니다. 이 브라우저에 구글 계정이 로그인되어 있어야 일정이 보입니다.');
  };

  const restore = async (version: Version) => {
    await boardRef.current?.flush();
    boardRef.current?.discard();
    const rev = randomRev();
    restoreVersion(topic, version, rev);
    setPendingRev(rev);
  };

  const remove = async () => {
    await boardRef.current?.flush();
    trashTopic(topic.id);
    navigate(parent ? `/t/${parent.id}` : '/');
  };

  return (
    <div className="topic-page">
      <div className="topic-bar">
        <nav className="crumbs" aria-label="경로">
          {isHome ? (
            <span className="crumb-here">홈</span>
          ) : (
            <>
              <Link to="/">홈</Link>
              {path.slice(0, -1).map((step) => (
                <span key={step.id}>
                  <span className="crumb-sep">›</span>
                  <Link to={`/t/${step.id}`}>{step.title || '제목 없음'}</Link>
                </span>
              ))}
              <span className="crumb-sep">›</span>
              {renaming ? (
                <form className="rename" onSubmit={submitTitle}>
                  <input
                    aria-label="토픽 이름"
                    value={draftTitle}
                    autoFocus
                    onChange={(event) => setDraftTitle(event.target.value)}
                    onBlur={submitTitle}
                    onKeyDown={(event) => event.key === 'Escape' && setRenaming(false)}
                  />
                </form>
              ) : (
                <button
                  type="button"
                  className="crumb-title"
                  title="이름 바꾸기"
                  onClick={() => {
                    setDraftTitle(topic.title);
                    setRenaming(true);
                  }}
                >
                  {topic.title || '제목 없음'}
                </button>
              )}
            </>
          )}
        </nav>

        <div className="topic-actions">
          {editable && (
            <>
              <button type="button" onClick={() => setCreating(true)}>
                + 토픽
              </button>
              <button type="button" onClick={addCalendar}>
                캘린더
              </button>
              <button type="button" aria-pressed={panel === 'timetable'} onClick={() => togglePanel('timetable')}>
                일정표
              </button>
              <button type="button" onClick={toggleWheel} title="마우스 휠 동작 바꾸기">
                {wheel === 'zoom' ? '휠: 확대' : '휠: 이동'}
              </button>
            </>
          )}
          <div className="segmented" role="group" aria-label="화면 모드">
            <button type="button" aria-pressed={mode === 'edit'} onClick={() => changeMode('edit')}>
              편집
            </button>
            <button type="button" aria-pressed={mode === 'view'} onClick={() => changeMode('view')}>
              보기
            </button>
          </div>
          {!isHome && (
            <button type="button" aria-pressed={panel === 'arc'} onClick={() => togglePanel('arc')}>
              준비물
            </button>
          )}
          <button type="button" aria-pressed={panel === 'history'} onClick={() => togglePanel('history')}>
            이력
          </button>
          {!isHome && !topic.deletedAt && (
            <button type="button" className="danger" onClick={() => void remove()}>
              휴지통으로
            </button>
          )}
        </div>
      </div>

      {topic.deletedAt && (
        <p className="notice">
          휴지통에 있는 토픽입니다.{' '}
          <button type="button" className="link" onClick={() => untrashTopic(topics, topic)}>
            되살리기
          </button>
        </p>
      )}
      {notice && (
        <p className="notice">
          {notice}{' '}
          <button type="button" className="link" onClick={() => setNotice(null)}>
            닫기
          </button>
        </p>
      )}

      {creating && (
        <form className="create-topic" onSubmit={submitNewTopic}>
          <input
            aria-label="새 토픽 이름"
            placeholder="새 토픽 이름"
            value={newTitle}
            autoFocus
            onChange={(event) => setNewTitle(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setCreating(false)}
          />
          <button type="submit" className="primary">
            만들기
          </button>
          <button type="button" onClick={() => setCreating(false)}>
            취소
          </button>
        </form>
      )}

      <div className="board">
        <Suspense fallback={<p className="splash">캔버스를 불러오는 중…</p>}>
          <Board
            key={`${topic.id}:${mountKey}`}
            ref={boardRef}
            topic={topic}
            topics={topics}
            editable={editable}
            wheelZoom={wheel === 'zoom'}
          />
          {panel === 'history' && (
            <History
              topic={topic}
              topics={topics}
              onRestore={(version) => void restore(version)}
              onClose={() => setPanel(null)}
            />
          )}
          {panel === 'arc' && !isHome && <ArcPanel topic={topic} onClose={() => setPanel(null)} />}
          {panel === 'timetable' && editable && (
            <TimetablePanel
              onDraw={(input) => {
                boardRef.current?.insertTimetable(input);
                setPanel(null);
              }}
              onClose={() => setPanel(null)}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
}
