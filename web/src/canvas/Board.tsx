import '@excalidraw/excalidraw/index.css';
import {
  CaptureUpdateAction,
  Excalidraw,
  FONT_FAMILY,
  MainMenu,
  restoreElements,
  viewportCoordsToSceneCoords,
} from '@excalidraw/excalidraw';
import type { ClipboardData } from '@excalidraw/excalidraw/clipboard';
import type { ExcalidrawElement, NonDeletedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { randomRev, saveScene, type Topic } from '../topics';
import {
  embedElements,
  linkCardElements,
  parseTable,
  seedElements,
  tableElements,
  topicShapeElements,
  type ParsedTable,
  type Point,
} from './elements';
import { loadFiles, uploadMissingFiles } from './files';
import { timetableElements, type TimetableInput } from './timetable';
import { embedSize, isPlainCalendarUrl, parseUrl } from './urls';

/** Firestore 문서 한도(1MiB) 안에 들어가도록 그림 크기를 제한한다. */
const MAX_SCENE_CHARS = 950_000;
const SAVE_DELAY_MS = 800;

export type BoardHandle = {
  flush: () => Promise<void>;
  /** 이 캔버스는 더 이상 저장하지 않는다. 복원처럼 바깥에서 그림을 바꿀 때 쓴다. */
  discard: () => void;
  insertTopic: (id: string, title: string) => void;
  insertEmbed: (url: string) => void;
  insertTimetable: (input: TimetableInput) => void;
};

type Props = {
  topic: Topic;
  topics: Topic[];
  editable: boolean;
  wheelZoom: boolean;
};

type StoredScene = { elements?: ExcalidrawElement[]; appState?: { viewBackgroundColor?: string } };

function parseScene(scene: string | null): StoredScene | null {
  if (!scene) return null;
  try {
    return JSON.parse(scene) as StoredScene;
  } catch {
    return null;
  }
}

/** 저장하는 것은 도형과 배경색뿐이다. 화면 이동·선택·제목 같은 상태는 저장하지 않는다. */
function serialize(api: ExcalidrawImperativeAPI): string {
  return JSON.stringify({
    type: 'excalidraw',
    version: 2,
    elements: api.getSceneElements(),
    appState: { viewBackgroundColor: api.getAppState().viewBackgroundColor },
  });
}

function internalPath(link: string): string | null {
  if (link.startsWith('/t/')) return link;
  try {
    const url = new URL(link);
    return url.origin === window.location.origin && url.pathname.startsWith('/t/') ? url.pathname : null;
  } catch {
    return null;
  }
}

function usePrefersDark(): boolean {
  const query = '(prefers-color-scheme: dark)';
  const [dark, setDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return dark;
}

async function loadInitial(topic: Topic, topics: Topic[], uploaded: Set<string>): Promise<ExcalidrawInitialDataState> {
  const stored = parseScene(topic.scene);
  const elements = stored?.elements ?? seedElements(topic.id, topic, topics);
  const files = await loadFiles(topic.id, elements);
  for (const file of files) uploaded.add(file.id);
  return {
    elements,
    files: Object.fromEntries(files.map((file) => [file.id, file])),
    scrollToContent: true,
    appState: {
      viewBackgroundColor: stored?.appState?.viewBackgroundColor ?? '#ffffff',
      currentItemFontFamily: FONT_FAMILY.Nunito,
      currentItemRoughness: 0,
    },
  };
}

const Board = forwardRef<BoardHandle, Props>(function Board({ topic, topics, editable, wheelZoom }, ref) {
  const navigate = useNavigate();
  const dark = usePrefersDark();
  const wrapRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const topicRef = useRef(topic);
  topicRef.current = topic;
  const topicsRef = useRef(topics);
  topicsRef.current = topics;

  /** 마지막으로 저장한(또는 불러온) 그림. 이것과 다를 때만 저장한다. 불러오기가 끝나기 전에는 null. */
  const baselineRef = useRef<string | null>(null);
  const localRevRef = useRef(topic.sceneRev);
  const timerRef = useRef(0);
  const uploadedRef = useRef(new Set<string>());
  const pointerRef = useRef<Point | null>(null);
  const discardedRef = useRef(false);
  const editableRef = useRef(editable);
  editableRef.current = editable;

  const settleBaseline = useCallback(() => {
    // 불러온 그림이 화면에 반영된 뒤의 모습을 기준으로 삼아야, 열기만 했는데 저장되는 일이 없다.
    window.setTimeout(() => {
      const api = apiRef.current;
      if (!api) return;
      baselineRef.current = serialize(api);
      // 보기 모드로 열면 전체가 화면에 들어오게 맞춘다.
      if (!editableRef.current) api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9 });
    }, 400);
  }, []);

  const [initialData] = useState(() =>
    loadInitial(topic, topics, uploadedRef.current).then((data) => {
      settleBaseline();
      return data;
    }),
  );

  const save = useCallback(async () => {
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
    const api = apiRef.current;
    if (!api || baselineRef.current === null || discardedRef.current) return;
    const json = serialize(api);
    if (json === baselineRef.current) return;
    if (json.length > MAX_SCENE_CHARS) {
      api.setToast({ message: '그림이 너무 커서 저장하지 못했습니다. 큰 그림이나 표를 다른 토픽으로 나눠 주세요.' });
      return;
    }
    baselineRef.current = json;
    const rev = randomRev();
    localRevRef.current = rev;
    const current = topicRef.current;
    const failed = await uploadMissingFiles(current.id, api.getSceneElements(), api.getFiles(), uploadedRef.current);
    if (failed.length) api.setToast({ message: '사진이 너무 커서 저장하지 못한 것이 있습니다.' });
    saveScene(topicRef.current, json, rev);
  }, []);

  const onChange = useCallback(() => {
    if (baselineRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
  }, [save]);

  // 다른 기기에서 저장한 그림을 받는다. 이 기기에서 편집 중이면 이 기기의 그림을 우선한다.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !topic.sceneRev || topic.sceneRev === localRevRef.current || timerRef.current) return;
    localRevRef.current = topic.sceneRev;
    baselineRef.current = null;
    const stored = parseScene(topic.scene);
    const elements = restoreElements(stored?.elements ?? seedElements(topic.id, topic, topicsRef.current), null);
    void loadFiles(topic.id, elements).then((files) => {
      for (const file of files) uploadedRef.current.add(file.id);
      api.addFiles(files);
    });
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    settleBaseline();
  }, [topic.sceneRev, topic.scene, topic.id, settleBaseline]);

  // 떠나거나 창을 가릴 때 남은 변경을 바로 저장한다.
  useEffect(() => {
    const flushNow = () => {
      if (timerRef.current) void save();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('beforeunload', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
      flushNow();
    };
  }, [save]);

  // 휠: Excalidraw는 휠을 이동, Ctrl+휠을 확대로 쓴다. 확대 모드에서는 휠을 Ctrl+휠로 바꿔 넘긴다.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !wheelZoom) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.isTrusted || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!(event.target instanceof HTMLCanvasElement)) return;
      event.preventDefault();
      event.stopPropagation();
      const scale = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 100 : 1;
      event.target.dispatchEvent(
        new WheelEvent('wheel', {
          deltaX: event.deltaX * scale,
          deltaY: event.deltaY * scale,
          clientX: event.clientX,
          clientY: event.clientY,
          screenX: event.screenX,
          screenY: event.screenY,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    wrap.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => wrap.removeEventListener('wheel', onWheel, { capture: true });
  }, [wheelZoom]);

  // 보기 모드로 바꾸면 전체가 화면에 들어오게 맞춘다.
  useEffect(() => {
    if (editable) return;
    apiRef.current?.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9, animate: true });
  }, [editable]);

  const anchor = useCallback((): Point => {
    const api = apiRef.current!;
    if (pointerRef.current) return pointerRef.current;
    const state = api.getAppState();
    return viewportCoordsToSceneCoords(
      { clientX: state.offsetLeft + state.width / 2, clientY: state.offsetTop + state.height / 2 },
      state,
    );
  }, []);

  const insert = useCallback((elements: ExcalidrawElement[]) => {
    const api = apiRef.current;
    if (!api || elements.length === 0) return;
    // 글자는 도형에 딸려 있으므로 도형만 선택한다. 표처럼 묶인 것은 묶음째 선택한다.
    const selectable = elements.filter((element) => !(element.type === 'text' && element.containerId));
    const groupIds = new Set(selectable.flatMap((element) => element.groupIds));
    api.updateScene({
      elements: [...api.getSceneElementsIncludingDeleted(), ...elements],
      appState: {
        selectedElementIds: Object.fromEntries(selectable.map((element) => [element.id, true as const])),
        selectedGroupIds: Object.fromEntries([...groupIds].map((id) => [id, true as const])),
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    // 위쪽 버튼으로 넣은 뒤에도 바로 붙여넣기·단축키가 캔버스로 가도록 초점을 돌려준다.
    wrapRef.current?.querySelector<HTMLElement>('.excalidraw')?.focus();
  }, []);

  const insertTable = useCallback(
    (table: ParsedTable) => {
      insert(tableElements(table, anchor()));
      if (table.truncated) apiRef.current?.setToast({ message: '표가 커서 앞쪽 80줄, 20칸까지만 넣었습니다.' });
    },
    [anchor, insert],
  );

  // 엑셀은 표와 함께 표를 찍은 그림도 클립보드에 넣는다. Excalidraw는 그림이 있으면 그림부터 붙이므로,
  // 표는 Excalidraw보다 먼저 가로챈다.
  useEffect(() => {
    if (!editable) return;
    const onPasteCapture = (event: ClipboardEvent) => {
      const wrap = wrapRef.current;
      const active = document.activeElement;
      if (!apiRef.current || !wrap || !active || !wrap.contains(active)) return;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active as HTMLElement).isContentEditable) {
        return;
      }
      const table = parseTable(
        event.clipboardData?.getData('text/html') ?? '',
        event.clipboardData?.getData('text/plain') ?? '',
      );
      if (!table) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      insertTable(table);
    };
    window.addEventListener('paste', onPasteCapture, { capture: true });
    return () => window.removeEventListener('paste', onPasteCapture, { capture: true });
  }, [editable, insertTable]);

  const onPaste = useCallback(
    (data: ClipboardData, event: ClipboardEvent | null): boolean => {
      const api = apiRef.current;
      if (!api || !editable) return true;
      if (data.elements?.length) return true;
      const text = data.text ?? event?.clipboardData?.getData('text/plain') ?? '';
      const url = parseUrl(text);
      if (url) {
        if (embedSize(url)) {
          insert(embedElements(url, anchor()));
        } else {
          insert(linkCardElements(url, anchor()));
          if (isPlainCalendarUrl(url)) {
            api.setToast({ message: '구글 캘린더 일반 주소는 띄울 수 없어 링크로 넣었습니다. 위쪽 "캘린더" 버튼을 쓰세요.' });
          }
        }
        return false;
      }
      return true;
    },
    [editable, anchor, insert],
  );

  const onLinkOpen = useCallback(
    (element: NonDeletedExcalidrawElement, event: CustomEvent) => {
      const path = element.link ? internalPath(element.link) : null;
      if (!path) return;
      event.preventDefault();
      void save().then(() => navigate(path));
    },
    [navigate, save],
  );

  useImperativeHandle(
    ref,
    () => ({
      flush: save,
      discard: () => {
        window.clearTimeout(timerRef.current);
        timerRef.current = 0;
        discardedRef.current = true;
      },
      insertTopic: (id, title) => insert(topicShapeElements(id, title, anchor())),
      insertEmbed: (url) => {
        const parsed = parseUrl(url);
        if (parsed) insert(embedElements(parsed, anchor()));
      },
      insertTimetable: (input) => {
        const elements = timetableElements(input, anchor());
        insert(elements);
        // 표가 크므로 넣은 뒤 표 전체가 화면에 들어오게 맞춘다.
        apiRef.current?.scrollToContent(elements, { fitToViewport: true, viewportZoomFactor: 0.9, animate: true });
      },
    }),
    [anchor, insert, save],
  );

  return (
    <div className="excalidraw-wrap" ref={wrapRef}>
      <Excalidraw
        excalidrawAPI={(api) => {
          apiRef.current = api;
        }}
        initialData={initialData}
        onChange={onChange}
        onPaste={onPaste}
        onLinkOpen={onLinkOpen}
        onPointerUpdate={({ pointer }) => {
          pointerRef.current = { x: pointer.x, y: pointer.y };
        }}
        validateEmbeddable
        viewModeEnabled={!editable}
        theme={dark ? 'dark' : 'light'}
        langCode="ko-KR"
        name={topic.title}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
    </div>
  );
});

export default Board;
