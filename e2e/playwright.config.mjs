import { defineConfig } from '@playwright/test';
// Own ports and an own database, so your development data and servers are not touched. Everything else comes from ../.env.example.
const env = { PORT: '3100', OCPP_PORT: '3101', PUBLIC_API_URL: 'http://localhost:3100', CORS_ORIGINS: 'http://localhost:8181', TEST_METER_INTERVAL_S: '3', TEST_LOGIN_CODE: '123456' };
export default defineConfig({
  testDir: 'tests', workers: 1, timeout: 180_000, expect: { timeout: 20_000 }, reporter: 'list',
  use: { actionTimeout: 20_000, screenshot: 'only-on-failure', acceptDownloads: true, launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined } },
  webServer: [
    { command: 'node stack.mjs', url: 'http://localhost:3100/api/v1/health', timeout: 120_000, env, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
    { command: 'npx vite build --outDir ../e2e/.portal --emptyOutDir && npx vite preview --outDir ../e2e/.portal --port 5274 --strictPort', cwd: '../admin', url: 'http://localhost:5274', env },
    { command: 'npx expo start --web --port 8181 --clear', cwd: '../mobile', url: 'http://localhost:8181', timeout: 180_000, env: { ...env, CI: '1', EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' } },
  ],
});
