import type { ExcalidrawElement, FileId } from '@excalidraw/excalidraw/element/types';
import type { BinaryFileData, BinaryFiles, DataURL } from '@excalidraw/excalidraw/types';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { filesCol } from '../topics';

/** Firestore 문서 하나는 1MiB까지라서, 사진은 이 길이 안으로 줄여서 저장한다. */
const MAX_DATA_URL = 900_000;

function imageFileIds(elements: readonly ExcalidrawElement[]): FileId[] {
  const ids = new Set<FileId>();
  for (const element of elements) {
    if (element.type === 'image' && element.fileId && !element.isDeleted) ids.add(element.fileId);
  }
  return [...ids];
}

export async function loadFiles(topicId: string, elements: readonly ExcalidrawElement[]): Promise<BinaryFileData[]> {
  const snaps = await Promise.all(
    imageFileIds(elements).map((id) => getDoc(doc(filesCol(topicId), id)).catch(() => null)),
  );
  return snaps.flatMap((snap) => {
    if (!snap?.exists()) return [];
    const data = snap.data();
    return [
      {
        id: snap.id as FileId,
        mimeType: data.mimeType,
        dataURL: data.dataURL as DataURL,
        created: data.created ?? Date.now(),
      } as BinaryFileData,
    ];
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('사진을 읽지 못했습니다.'));
    image.src = src;
  });
}

async function shrink(file: BinaryFileData): Promise<{ mimeType: string; dataURL: string } | null> {
  if (file.dataURL.length <= MAX_DATA_URL) return { mimeType: file.mimeType, dataURL: file.dataURL };
  const image = await loadImage(file.dataURL);
  let scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.55]) {
      const dataURL = canvas.toDataURL('image/webp', quality);
      if (dataURL.length <= MAX_DATA_URL) return { mimeType: dataURL.slice(5, dataURL.indexOf(';')), dataURL };
    }
    scale *= 0.7;
  }
  return null;
}

/** 그림에 새로 들어온 사진을 저장한다. 다른 토픽에서 복사해 온 사진도 이 토픽에 한 벌 둔다. */
export async function uploadMissingFiles(
  topicId: string,
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
  uploaded: Set<string>,
): Promise<string[]> {
  const failed: string[] = [];
  for (const id of imageFileIds(elements)) {
    if (uploaded.has(id)) continue;
    const file = files[id];
    if (!file) continue;
    const stored = await shrink(file).catch(() => null);
    if (!stored) {
      failed.push(id);
      continue;
    }
    uploaded.add(id);
    void setDoc(doc(filesCol(topicId), id), { ...stored, created: file.created ?? Date.now() });
  }
  return failed;
}
