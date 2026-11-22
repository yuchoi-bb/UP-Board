import { Link } from 'react-router-dom';
import { useTopics } from '../App';
import { childrenOf, type Topic } from '../topics';

function Branch({ topics, parentId }: { topics: Topic[]; parentId: string | null }) {
  const items = childrenOf(topics, parentId);
  if (items.length === 0) return null;
  return (
    <ul className="tree">
      {items.map((topic) => (
        <li key={topic.id}>
          <Link to={`/t/${topic.id}`}>{topic.title || '제목 없음'}</Link>
          <Branch topics={topics} parentId={topic.id} />
        </li>
      ))}
    </ul>
  );
}

/** 캔버스에서 토픽 도형을 지워도 토픽은 남는다. 그런 토픽도 여기서 찾아 들어갈 수 있다. */
export function AllTopics() {
  const { topics, loaded } = useTopics();
  return (
    <>
      <h1>모든 토픽</h1>
      {!loaded && <p className="muted">불러오는 중…</p>}
      {loaded && childrenOf(topics, null).length === 0 && <p className="empty">아직 토픽이 없습니다.</p>}
      <Branch topics={topics} parentId={null} />
      <Link to="/trash">휴지통</Link>
    </>
  );
}
