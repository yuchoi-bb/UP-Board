import { onAuthStateChanged, type User } from 'firebase/auth';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { auth } from './firebase';
import { AllTopics } from './pages/AllTopics';
import { Login } from './pages/Login';
import { Settings } from './pages/Settings';
import { TopicPage } from './pages/TopicPage';
import { Trash } from './pages/Trash';
import { subscribeTopics, type Topic } from './topics';

type TopicsState = { topics: Topic[]; loaded: boolean };

const TopicsContext = createContext<TopicsState>({ topics: [], loaded: false });
export const useTopics = () => useContext(TopicsContext);

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="page-scroll">
      <div className="page">{children}</div>
    </div>
  );
}

function Shell() {
  const [state, setState] = useState<TopicsState>({ topics: [], loaded: false });
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeTopics(
        (topics) => setState({ topics, loaded: true }),
        (err) => setError(err.message),
      ),
    [],
  );

  return (
    <TopicsContext.Provider value={state}>
      <div className="shell">
        <header className="topbar">
          <Link to="/" className="brand">
            UP-Board
          </Link>
          <nav className="topbar-nav">
            <Link to="/topics">목록</Link>
            <Link to="/settings">설정</Link>
          </nav>
        </header>
        {error && <p className="notice notice-error">토픽을 불러오지 못했습니다: {error}</p>}
        <main className="main">
          <Routes>
            <Route path="/" element={<TopicPage />} />
            <Route path="/t/:id" element={<TopicPage />} />
            <Route path="/topics" element={<Page><AllTopics /></Page>} />
            <Route path="/settings" element={<Page><Settings /></Page>} />
            <Route path="/trash" element={<Page><Trash /></Page>} />
            <Route path="*" element={<Page><p className="empty">없는 페이지입니다.</p></Page>} />
          </Routes>
        </main>
      </div>
    </TopicsContext.Provider>
  );
}

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);

  if (user === undefined) return <p className="splash">불러오는 중…</p>;
  return user ? <Shell /> : <Login />;
}
