import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import type { ArcLink } from './arc';
import { db } from './firebase';

/** 첫 화면 보드. 다른 토픽과 같은 컬렉션에 있지만 목록에는 나오지 않는다. */
export const HOME_ID = 'home';

/** 그림을 자동 저장할 때는 이 간격에 한 번만 이전 상태를 이력에 남긴다. 저장할 때마다 남기면 이력이 금방 찬다. */
export const SCENE_VERSION_INTERVAL_MS = 10 * 60 * 1000;
export const MAX_VERSIONS = 50;

export type TopicLink = { label: string; url: string };
export type Author = 'me' | 'ai';

/** 되돌릴 수 있는 토픽 내용. `scene`은 Excalidraw 그림(JSON 문자열)이다. */
export type TopicContent = { title: string; content: string; links: TopicLink[]; scene: string | null };

export type Topic = TopicContent & {
  id: string;
  parentId: string | null;
  order: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  updatedBy: Author;
  updatedSummary: string;
  turnId: string | null;
  deletedAt: Timestamp | null;
  /** 마지막으로 이력을 남긴 시각 */
  versionedAt: Timestamp | null;
  /** 그림을 저장할 때마다 바뀌는 값. 다른 기기에서 저장했는지 알아보는 데 쓴다. */
  sceneRev: string | null;
  /** 이 토픽에 연결한 Supplies(Arc) 분류. 그 분류의 할 일을 준비물로 보여준다. */
  arcLink: ArcLink | null;
};

/** 토픽의 예전 상태 한 벌. `createdAt`은 그 상태가 만들어진 시각이다. */
export type Version = TopicContent & {
  id: string;
  author: Author;
  summary: string;
  turnId: string | null;
  createdAt: Timestamp;
  archivedAt: Timestamp;
};

const topicsCol = () => collection(db, 'topics');
const topicRef = (id: string) => doc(db, 'topics', id);
const versionsCol = (topicId: string) => collection(db, 'topics', topicId, 'versions');
export const filesCol = (topicId: string) => collection(db, 'topics', topicId, 'files');

function toTopic(id: string, data: DocumentData): Topic {
  return {
    ...(data as Topic),
    id,
    content: data.content ?? '',
    links: data.links ?? [],
    scene: data.scene ?? null,
    versionedAt: data.versionedAt ?? null,
    sceneRev: data.sceneRev ?? null,
    arcLink: data.arcLink ?? null,
  };
}

export function subscribeTopics(onChange: (topics: Topic[]) => void, onError: (error: Error) => void): () => void {
  return onSnapshot(
    topicsCol(),
    (snapshot) => onChange(snapshot.docs.map((d) => toTopic(d.id, d.data({ serverTimestamps: 'estimate' })))),
    onError,
  );
}

export function subscribeVersions(topicId: string, onChange: (versions: Version[]) => void): () => void {
  return onSnapshot(query(versionsCol(topicId), orderBy('archivedAt', 'desc')), (snapshot) => {
    onChange(
      snapshot.docs.map((d) => {
        const data = d.data({ serverTimestamps: 'estimate' });
        return { ...(data as Version), id: d.id, links: data.links ?? [], scene: data.scene ?? null };
      }),
    );
  });
}

export function childrenOf(topics: Topic[], parentId: string | null): Topic[] {
  return topics
    .filter((topic) => topic.id !== HOME_ID && topic.parentId === parentId && !topic.deletedAt)
    .sort((a, b) => a.order - b.order);
}

/** 루트부터 해당 토픽까지의 경로. 토픽이 없으면 빈 배열. */
export function pathTo(topics: Topic[], id: string): Topic[] {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const path: Topic[] = [];
  const seen = new Set<string>();
  let current = byId.get(id);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return path;
}

export function descendantIds(topics: Topic[], id: string): string[] {
  const result: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const parent = stack.pop()!;
    for (const topic of topics) {
      if (topic.parentId === parent && !result.includes(topic.id)) {
        result.push(topic.id);
        stack.push(topic.id);
      }
    }
  }
  return result;
}

function newTopicFields(title: string, parentId: string | null) {
  return {
    title,
    content: '',
    links: [],
    scene: null,
    sceneRev: null,
    parentId,
    order: Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: 'me',
    updatedSummary: '생성',
    turnId: null,
    deletedAt: null,
    versionedAt: null,
  };
}

/** 오프라인에서도 동작하도록 서버 응답을 기다리지 않는다. */
export function createTopic(parentId: string | null, title: string): string {
  const ref = doc(topicsCol());
  void setDoc(ref, newTopicFields(title, parentId));
  return ref.id;
}

export function ensureHome(): void {
  void setDoc(topicRef(HOME_ID), newTopicFields('홈', null));
}

type SaveOptions = {
  summary: string;
  /** always: 무조건 이력을 남긴다. interval: 마지막 이력이 오래됐을 때만 남긴다. */
  archive: 'always' | 'interval';
  sceneRev?: string;
};

/**
 * 토픽 내용을 바꾼다. 바꾸기 직전 상태를 이력에 남기므로 언제든 되돌릴 수 있다.
 * `topic`은 화면이 알고 있는 최신 상태여야 한다.
 */
export function saveTopic(topic: Topic, patch: Partial<TopicContent>, options: SaveOptions): void {
  const batch = writeBatch(db);
  const due =
    options.archive === 'always' ||
    !topic.versionedAt ||
    Date.now() - topic.versionedAt.toMillis() >= SCENE_VERSION_INTERVAL_MS;
  if (due) {
    batch.set(doc(versionsCol(topic.id)), {
      title: topic.title,
      content: topic.content,
      links: topic.links,
      scene: topic.scene,
      author: topic.updatedBy,
      summary: topic.updatedSummary,
      turnId: topic.turnId,
      createdAt: topic.updatedAt,
      archivedAt: serverTimestamp(),
    });
  }
  batch.update(topicRef(topic.id), {
    ...patch,
    ...(options.sceneRev ? { sceneRev: options.sceneRev } : {}),
    ...(due ? { versionedAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
    updatedBy: 'me',
    updatedSummary: options.summary,
    turnId: null,
  });
  void batch.commit().then(() => (due ? pruneVersions(topic.id) : undefined));
}

export function saveScene(topic: Topic, scene: string, sceneRev: string): void {
  saveTopic(topic, { scene }, { summary: '그림 편집', archive: 'interval', sceneRev });
}

export function renameTopic(topic: Topic, title: string): void {
  saveTopic(topic, { title }, { summary: '이름 변경', archive: 'always' });
}

export function restoreVersion(topic: Topic, version: Version, sceneRev: string): void {
  const when = version.createdAt.toDate().toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
  saveTopic(
    topic,
    { title: version.title, content: version.content, links: version.links, scene: version.scene },
    { summary: `복원 (${when} 버전)`, archive: 'always', sceneRev },
  );
}

async function pruneVersions(topicId: string): Promise<void> {
  const snapshot = await getDocs(query(versionsCol(topicId), orderBy('archivedAt', 'desc')));
  await Promise.all(snapshot.docs.slice(MAX_VERSIONS).map((d) => deleteDoc(d.ref)));
}

/** Arc 연결은 토픽 내용이 아니라 설정이라 이력에 남기지 않는다. */
export function setArcLink(id: string, arcLink: ArcLink | null): void {
  void updateDoc(topicRef(id), { arcLink });
}

export function trashTopic(id: string): void {
  void updateDoc(topicRef(id), { deletedAt: serverTimestamp() });
}

/** 휴지통에서 되살린다. 상위 토픽이 없어졌거나 휴지통에 있으면 최상위로 올린다. */
export function untrashTopic(topics: Topic[], topic: Topic): void {
  const ancestors = pathTo(topics, topic.id).slice(0, -1);
  const parentReachable =
    topic.parentId === null ||
    (ancestors.length > 0 && ancestors[0].parentId === null && ancestors.every((ancestor) => !ancestor.deletedAt));
  void updateDoc(topicRef(topic.id), {
    deletedAt: null,
    ...(parentReachable ? {} : { parentId: null, order: Date.now() }),
  });
}

/** 토픽과 하위 토픽, 이력, 사진을 영구 삭제한다. 되돌릴 수 없다. */
export async function purgeTopic(topics: Topic[], id: string): Promise<void> {
  for (const targetId of [...descendantIds(topics, id), id]) {
    for (const sub of [versionsCol(targetId), filesCol(targetId)]) {
      const snapshot = await getDocs(sub);
      await Promise.all(snapshot.docs.map((d) => deleteDoc(d.ref)));
    }
    await deleteDoc(topicRef(targetId));
  }
}

export function formatTime(timestamp: Timestamp | null | undefined): string {
  if (!timestamp) return '';
  return timestamp.toDate().toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}

export function randomRev(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
