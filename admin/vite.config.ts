import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, '..', ''), ...process.env };
  return {
    plugins: [react(), { name: 'brand', transformIndexHtml: (html) => html.replace('%BRAND%', env.PUBLIC_BRAND_NAME || 'EV Platform') }],
    envDir: '..',
    envPrefix: 'PUBLIC_', // nothing else from .env can reach the browser
    server: { port: Number(env.PORTAL_PORT || 5174), strictPort: true, proxy: { '/api': `http://localhost:${env.PORT || 3000}` } },
    build: { chunkSizeWarningLimit: 1500 },
  };
});
