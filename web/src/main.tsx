import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { initFirebase } from './firebase';
import './styles.css';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

// Excalidraw 글꼴을 다른 사이트(CDN)가 아니라 이 사이트에서 받는다. 빌드할 때 /fonts에 복사된다.
window.EXCALIDRAW_ASSET_PATH = '/';

const root = createRoot(document.getElementById('root')!);

try {
  initFirebase();
  root.render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
} catch (error) {
  root.render(<p className="splash">{(error as Error).message}</p>);
}
