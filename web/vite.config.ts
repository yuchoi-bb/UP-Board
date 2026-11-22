import react from '@vitejs/plugin-react';
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/** Excalidraw 글꼴을 빌드 결과(/fonts)에 넣는다. 개발 서버에서는 Excalidraw가 CDN에서 받는다. */
function excalidrawFonts(): Plugin {
  return {
    name: 'excalidraw-fonts',
    apply: 'build',
    closeBundle() {
      const from = fileURLToPath(new URL('./node_modules/@excalidraw/excalidraw/dist/prod/fonts', import.meta.url));
      const to = fileURLToPath(new URL('./dist/fonts', import.meta.url));
      cpSync(from, to, { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), excalidrawFonts()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:5001/demo-upboard/asia-northeast3/upboardApi',
    },
  },
});
