import { exportToSvg } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { useEffect, useRef, useState } from 'react';
import { formatTime, subscribeVersions, type Author, type Topic, type Version } from '../topics';
import { seedElements } from './elements';
import { loadFiles } from './files';

const authorLabel = (author: Author) => (author === 'ai' ? 'AI' : '나');

function versionElements(topic: Topic, version: Version, topics: Topic[]): ExcalidrawElement[] {
  if (version.scene) {
    try {
      return (JSON.parse(version.scene).elements ?? []) as ExcalidrawElement[];
    } catch {
      return [];
    }
  }
  return seedElements(topic.id, version, topics);
}

function Preview({ topic, version, topics }: { topic: Topic; version: Version; topics: Topic[] }) {
  const holder = useRef<HTMLDivElement>(null);
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const elements = versionElements(topic, version, topics).filter((element) => !element.isDeleted);
    setEmpty(elements.length === 0);
    if (elements.length === 0) return;
    void (async () => {
      const files = await loadFiles(topic.id, elements);
      const svg = await exportToSvg({
        elements,
        appState: { exportBackground: true, viewBackgroundColor: '#ffffff' },
        files: Object.fromEntries(files.map((file) => [file.id, file])),
      });
      if (cancelled || !holder.current) return;
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      holder.current.replaceChildren(svg);
    })();
    return () => {
      cancelled = true;
    };
  }, [topic, version, topics]);

  if (empty) return <p className="muted small">빈 그림</p>;
  return <div className="history-svg" ref={holder} />;
}

type Props = {
  topic: Topic;
  topics: Topic[];
  onRestore: (version: Version) => void;
  onClose: () => void;
};

export default function History({ topic, topics, onRestore, onClose }: Props) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => subscribeVersions(topic.id, setVersions), [topic.id]);
  const selected = versions?.find((version) => version.id === selectedId) ?? null;

  return (
    <aside className="history-panel" aria-label="변경 이력">
      <div className="row spread">
        <h2>변경 이력</h2>
        <button type="button" onClick={onClose}>
          닫기
        </button>
      </div>
      <p className="muted small">그림은 편집하는 동안 10분에 한 번씩 이전 상태가 남습니다.</p>
      <ol className="history-list">
        <li className="history-current">
          <span className="history-meta">
            <strong>현재</strong> · {authorLabel(topic.updatedBy)} · {topic.updatedSummary}
          </span>
          <span className="muted small">{formatTime(topic.updatedAt)}</span>
        </li>
        {versions?.map((version) => (
          <li key={version.id}>
            <button
              type="button"
              className={version.id === selectedId ? 'history-entry selected' : 'history-entry'}
              onClick={() => setSelectedId(version.id === selectedId ? null : version.id)}
            >
              <span className="history-meta">
                {authorLabel(version.author)} · {version.summary}
              </span>
              <span className="muted small">{formatTime(version.createdAt)}</span>
            </button>
          </li>
        ))}
      </ol>
      {versions?.length === 0 && <p className="muted small">아직 이전 버전이 없습니다.</p>}

      {selected && (
        <div className="history-preview">
          <div className="row spread">
            <span className="muted small">{formatTime(selected.createdAt)} 버전</span>
            <button
              type="button"
              className="primary"
              onClick={() => {
                onRestore(selected);
                setSelectedId(null);
              }}
            >
              이 버전으로 복원
            </button>
          </div>
          <strong>{selected.title}</strong>
          <Preview topic={topic} version={selected} topics={topics} />
        </div>
      )}
    </aside>
  );
}
