import { useEffect, useMemo, useState } from 'react';
import {
  arcErrorMessage,
  categoriesOf,
  matchesLink,
  subItemDone,
  subscribeArcItems,
  toggleItem,
  toggleSubItem,
  type ArcItem,
  type ArcLink,
} from '../arc';
import { setArcLink, type Topic } from '../topics';

const ARC_URL = 'https://up-wishlist.web.app';
const ALL = '';

function formatDate(millis: number | null): string {
  if (!millis) return '';
  const d = new Date(millis);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function sortItems(a: ArcItem, b: ArcItem): number {
  return Number(a.isDone) - Number(b.isDone) || (a.endDate ?? Infinity) - (b.endDate ?? Infinity) || a.position - b.position;
}

function Picker({ items, current, onPick, onCancel }: {
  items: ArcItem[];
  current: ArcLink | null;
  onPick: (link: ArcLink) => void;
  onCancel?: () => void;
}) {
  const categories = useMemo(() => categoriesOf(items), [items]);
  const majors = [...categories.keys()];
  const [major, setMajor] = useState(current?.major ?? majors[0] ?? '');
  const [minor, setMinor] = useState(current?.minor ?? ALL);
  const minors = categories.get(major) ?? [];
  const link: ArcLink = { major, minor: minor === ALL ? null : minor };
  const count = items.filter((item) => matchesLink(item, link)).length;

  if (majors.length === 0) {
    return <p className="muted small">Arc에 분류가 있는 할 일이 없습니다. Arc에서 할 일에 분류를 정해 주세요.</p>;
  }
  return (
    <div className="stack">
      <p className="muted small">Arc의 분류를 고르면 그 분류의 할 일이 이 토픽의 준비물로 보입니다. Arc에서 추가하면 여기에도 바로 나옵니다.</p>
      <label className="field">
        <span>대분류</span>
        <select
          aria-label="대분류"
          value={major}
          onChange={(event) => {
            setMajor(event.target.value);
            setMinor(ALL);
          }}
        >
          {majors.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>소분류</span>
        <select aria-label="소분류" value={minor} onChange={(event) => setMinor(event.target.value)}>
          <option value={ALL}>전체</option>
          {minors.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <div className="row">
        <button type="button" className="primary" disabled={!major} onClick={() => onPick(link)}>
          연결 ({count}개)
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            취소
          </button>
        )}
      </div>
    </div>
  );
}

type Props = { topic: Topic; onClose: () => void };

export default function ArcPanel({ topic, onClose }: Props) {
  const [items, setItems] = useState<ArcItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const link = topic.arcLink;

  useEffect(
    () =>
      subscribeArcItems(
        (next) => {
          setItems(next);
          setError(null);
        },
        (err) => setError(arcErrorMessage(err)),
      ),
    [],
  );

  const linked = useMemo(
    () => (items && link ? items.filter((item) => matchesLink(item, link)).sort(sortItems) : []),
    [items, link],
  );
  const total = linked.reduce((sum, item) => sum + Math.max(1, item.subItems.length), 0);
  const done = linked.reduce(
    (sum, item) =>
      sum + (item.subItems.length ? item.subItems.filter((sub) => subItemDone(sub, items ?? [])).length : Number(item.isDone)),
    0,
  );

  const run = (action: Promise<void>) => void action.catch((err: Error) => setError(arcErrorMessage(err)));

  return (
    <aside className="side-panel arc-panel" aria-label="준비물">
      <div className="row spread">
        <h2>준비물{link && items ? ` ${done}/${total}` : ''}</h2>
        <button type="button" onClick={onClose}>
          닫기
        </button>
      </div>
      {link && (
        <p className="muted small">
          Arc · {link.major}
          {link.minor ? ` › ${link.minor}` : ' (전체)'} ·{' '}
          <a href={ARC_URL} target="_blank" rel="noreferrer">
            Arc에서 열기
          </a>
        </p>
      )}
      {error && <p className="notice notice-error">{error}</p>}
      {!items && !error && <p className="muted small">Arc를 불러오는 중…</p>}

      {items && (!link || picking) && (
        <Picker
          items={items}
          current={link}
          onPick={(next) => {
            setArcLink(topic.id, next);
            setPicking(false);
          }}
          onCancel={link ? () => setPicking(false) : undefined}
        />
      )}

      {items && link && !picking && (
        <>
          {linked.length === 0 ? (
            <p className="muted small">이 분류에 할 일이 없습니다. Arc에서 추가하면 여기에 나옵니다.</p>
          ) : (
            <ul className="arc-list">
              {linked.map((item) => (
                <li key={item.id} className={item.isDone ? 'done' : ''}>
                  <label className="arc-item">
                    <input type="checkbox" checked={item.isDone} onChange={() => run(toggleItem(item))} />
                    <span className="arc-title">{item.title || '(제목 없음)'}</span>
                    {item.endDate && <span className="muted small">{formatDate(item.endDate)}</span>}
                  </label>
                  {item.memo && <p className="muted small arc-memo">{item.memo}</p>}
                  {item.subItems.length > 0 && (
                    <ul className="arc-subs">
                      {item.subItems.map((sub, index) => {
                        const checked = subItemDone(sub, items);
                        const missing = !!sub.linkedItemId && !items.some((candidate) => candidate.id === sub.linkedItemId);
                        return (
                          <li key={index} className={checked ? 'done' : ''}>
                            <label className="arc-item">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={missing}
                                onChange={() => run(toggleSubItem(item, index, items))}
                              />
                              <span className="arc-title">
                                {sub.title}
                                {sub.linkedItemId ? ' ›' : ''}
                              </span>
                              {sub.endDate && <span className="muted small">{formatDate(sub.endDate)}</span>}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="row">
            <button type="button" onClick={() => setPicking(true)}>
              분류 바꾸기
            </button>
            <button type="button" onClick={() => setArcLink(topic.id, null)}>
              연결 끊기
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
