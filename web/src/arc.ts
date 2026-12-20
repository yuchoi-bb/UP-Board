import { collection, doc, onSnapshot, query, updateDoc, where, type DocumentData } from 'firebase/firestore';
import { auth, suppliesDb } from './firebase';

/**
 * Supplies(Arc)의 할 일. Arc 웹(up-wishlist.web.app)의 readItem과 같은 방식으로 읽는다.
 * 쓸 때는 Arc가 쓰는 필드 이름과 모양을 그대로 지킨다. 다르면 Arc 앱이 다음에 읽을 때 버린다.
 */
export type ArcSubItem = { title: string; done: boolean; endDate: number | null; linkedItemId: string | null };
export type ArcItem = {
  id: string;
  title: string;
  memo: string | null;
  subItems: ArcSubItem[];
  majorCategory: string | null;
  minorCategory: string | null;
  endDate: number | null;
  isDone: boolean;
  position: number;
  shared: boolean;
};

/** 토픽에 연결한 Arc 분류. minor가 null이면 대분류 전체다. */
export type ArcLink = { major: string; minor: string | null };

function readItem(id: string, d: DocumentData, shared: boolean): ArcItem {
  return {
    id,
    title: d.title ?? '',
    memo: d.memo ?? null,
    subItems: (Array.isArray(d.subItems) ? d.subItems : []).map((s: DocumentData | null) => ({
      title: s?.title ?? '',
      done: s?.done === true,
      endDate: s?.endDate ?? null,
      linkedItemId: s?.linkedItemId || null,
    })),
    majorCategory: d.majorCategory ?? null,
    minorCategory: d.minorCategory ?? null,
    endDate: d.endDate ?? null,
    isDone: d.isDone === true,
    position: d.position ?? 0,
    shared,
  };
}

const uid = () => {
  const id = auth.currentUser?.uid;
  if (!id) throw new Error('로그인이 필요합니다.');
  return id;
};
const ownCol = () => collection(suppliesDb, 'users', uid(), 'wishlist_items');
const sharedCol = () => collection(suppliesDb, 'shared_items');
const refFor = (item: ArcItem) => doc(item.shared ? sharedCol() : ownCol(), item.id);

/**
 * 이 계정의 할 일 전체(본인 것 + Arc에서 다른 계정과 공유 중인 것)를 실시간으로 받는다.
 * 공유 목록을 못 읽어도(규칙에 없으면) 본인 것은 보여준다.
 */
export function subscribeArcItems(onChange: (items: ArcItem[]) => void, onError: (error: Error) => void): () => void {
  let own: ArcItem[] | null = null;
  let shared: ArcItem[] = [];
  const emit = () => {
    if (!own) return;
    const byId = new Map<string, ArcItem>();
    for (const item of own) byId.set(item.id, item);
    for (const item of shared) byId.set(item.id, item);
    onChange([...byId.values()]);
  };
  const stopOwn = onSnapshot(
    ownCol(),
    (snapshot) => {
      own = snapshot.docs.map((d) => readItem(d.id, d.data(), false));
      emit();
    },
    onError,
  );
  const stopShared = onSnapshot(
    query(sharedCol(), where('members', 'array-contains', uid())),
    (snapshot) => {
      shared = snapshot.docs.map((d) => readItem(d.id, d.data(), true));
      emit();
    },
    () => {},
  );
  return () => {
    stopOwn();
    stopShared();
  };
}

export function matchesLink(item: ArcItem, link: ArcLink): boolean {
  return item.majorCategory === link.major && (link.minor === null || item.minorCategory === link.minor);
}

/** 할 일들에 쓰인 분류. 대분류마다 소분류 목록. */
export function categoriesOf(items: ArcItem[]): Map<string, string[]> {
  const result = new Map<string, Set<string>>();
  for (const item of items) {
    if (!item.majorCategory) continue;
    const minors = result.get(item.majorCategory) ?? new Set<string>();
    if (item.minorCategory) minors.add(item.minorCategory);
    result.set(item.majorCategory, minors);
  }
  return new Map(
    [...result.entries()].sort(([a], [b]) => a.localeCompare(b, 'ko')).map(([major, minors]) => [major, [...minors].sort((a, b) => a.localeCompare(b, 'ko'))]),
  );
}

/** 할 일 전체의 완료를 뒤집는다. 세부항목은 건드리지 않는다(Arc와 같은 뜻). */
export function toggleItem(item: ArcItem): Promise<void> {
  return updateDoc(refFor(item), { isDone: !item.isDone });
}

/**
 * 세부항목 하나를 뒤집는다. Firestore는 배열의 한 칸만 고칠 수 없어서 목록 전체를 다시 쓴다.
 * 다른 할 일에 연결된 세부항목은 그 할 일의 완료를 뒤집는다(Arc와 같은 뜻).
 */
export function toggleSubItem(item: ArcItem, index: number, items: ArcItem[]): Promise<void> {
  const linkedId = item.subItems[index]?.linkedItemId;
  if (linkedId) {
    const target = items.find((candidate) => candidate.id === linkedId);
    if (!target) return Promise.reject(new Error('연결된 할 일을 찾지 못했습니다.'));
    return toggleItem(target);
  }
  return updateDoc(refFor(item), {
    subItems: item.subItems.map((s, i) => ({
      title: s.title,
      done: i === index ? !s.done : s.done,
      endDate: s.endDate,
      linkedItemId: s.linkedItemId ?? null,
    })),
  });
}

/** 세부항목의 완료 여부. 연결된 세부항목은 연결된 할 일을 따른다. */
export function subItemDone(sub: ArcSubItem, items: ArcItem[]): boolean {
  if (!sub.linkedItemId) return sub.done;
  return items.find((item) => item.id === sub.linkedItemId)?.isDone ?? sub.done;
}

export function arcErrorMessage(error: Error & { code?: string }): string {
  if (error.code === 'permission-denied') {
    return 'Supplies 데이터를 읽을 권한이 없습니다. Supplies(기본 데이터베이스) 규칙이 users/{uid}를 그 계정에 열어 두었는지 확인해 주세요.';
  }
  return error.message;
}
