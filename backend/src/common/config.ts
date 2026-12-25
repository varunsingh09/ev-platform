/** The only place in the backend that reads settings. Checked once at startup; explained in .env.example. */
const env = process.env;
const production = env.NODE_ENV === 'production';

function need(name: string, minLength = 1): string {
  const value = env[name] ?? '';
  if (value.length < minLength) throw new Error(`${name} must be set${minLength > 1 ? ` (at least ${minLength} characters)` : ''}`);
  return value;
}
const flag = (name: string, fallback: boolean) => (env[name] ? env[name] === 'true' : fallback);
function num(name: string, fallback: number, min = 1): number {
  const value = env[name] ? Number(env[name]) : fallback;
  if (!Number.isFinite(value) || value < min) throw new Error(`${name} must be a number of at least ${min}`);
  return value;
}

export const config = {
  production,
  brand: env.PUBLIC_BRAND_NAME || 'EV Platform',
  port: num('PORT', 3000),
  ocppPort: num('OCPP_PORT', 3001),
  databaseUrl: need('DATABASE_URL'),
  redisUrl: need('REDIS_URL'),
  corsOrigins: (env.CORS_ORIGINS ?? '').split(',').filter(Boolean),
  trustProxy: num('TRUST_PROXY_HOPS', 0, 0),
  swagger: {
    enabled: flag('SWAGGER_ENABLED', !production),
    path: (env.SWAGGER_PATH || 'docs').replace(/^\/+|\/+$/g, ''),
    title: env.SWAGGER_TITLE || `${env.PUBLIC_BRAND_NAME || 'EV Platform'} API`,
    user: env.SWAGGER_USER ?? '',
    password: env.SWAGGER_PASSWORD ?? '',
    tryItOut: flag('SWAGGER_TRY_IT_OUT', true),
  },
  quiet: env.LOG === 'off', // tests
  login: {
    jwtSecret: need('JWT_SECRET', 32),
    accessMinutes: num('ACCESS_TOKEN_MINUTES', 15),
    refreshDays: num('REFRESH_TOKEN_DAYS', 30),
    codeMinutes: num('LOGIN_CODE_MINUTES', 5),
    codeAttempts: num('LOGIN_CODE_ATTEMPTS', 5),
    codesPer10Min: num('LOGIN_CODES_PER_10_MIN', 3),
    testCode: env.TEST_LOGIN_CODE ?? '',
    smsProvider: env.SMS_PROVIDER || 'console',
  },
  perMinute: {
    login: num('RATE_PER_LOGIN', 300), address: num('RATE_PER_ADDRESS', 1000), code: num('RATE_LOGIN_CODE', 60), verify: num('RATE_LOGIN_VERIFY', 100),
    adminLogin: num('RATE_ADMIN_LOGIN', 10), refresh: num('RATE_TOKEN_REFRESH', 1000), webhook: num('RATE_WEBHOOK', 1000),
  },
  startTimeoutS: num('SESSION_START_TIMEOUT_S', 90),
  commandTimeoutS: num('CHARGER_COMMAND_TIMEOUT_S', 30),
  chargerOfflineMinutes: num('CHARGER_OFFLINE_MINUTES', 3),
  sessionLostHours: num('SESSION_LOST_HOURS', 12),
  bookingDaysAhead: num('BOOKING_DAYS_AHEAD', 7),
  bookingsPerCustomer: num('BOOKINGS_PER_CUSTOMER', 2),
  cleanupS: num('CLEANUP_INTERVAL_S', 20),
  alertHours: num('STATION_ALERT_HOURS', 12),
  busyHoursMinSessions: num('BUSY_HOURS_MIN_SESSIONS', 20),
  estimate: { acW: num('ESTIMATE_CAR_AC_KW', 7) * 1000, dcW: num('ESTIMATE_CAR_DC_KW', 50) * 1000, lossPercent: num('ESTIMATE_LOSS_PERCENT', 10, 0), kmPerKwh: num('ESTIMATE_KM_PER_KWH', 6) },
  topupMinPaise: num('TOPUP_MIN_RUPEES', 100) * 100,
  topupMaxPaise: num('TOPUP_MAX_RUPEES', 20_000) * 100,
  defaultGstBps: Math.round(num('DEFAULT_GST_PERCENT', 18, 0) * 100),
  defaultCommissionBps: Math.round(num('DEFAULT_COMMISSION_PERCENT', 10, 0) * 100),
  sacCode: env.GST_SAC_CODE || '998714',
  mockPayments: flag('PAYMENTS_MOCK_ENABLED', false),
  gatewayTimeoutS: num('PAYMENT_GATEWAY_TIMEOUT_S', 15),
  paymentExpiresDays: num('PAYMENT_EXPIRES_DAYS', 3),
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID ?? '',
    keySecret: env.RAZORPAY_KEY_SECRET ?? '',
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET ?? '',
    baseUrl: env.RAZORPAY_BASE_URL || 'https://api.razorpay.com/v1',
  },
};

if (config.login.testCode && !/^[0-9]{6}$/.test(config.login.testCode)) throw new Error('TEST_LOGIN_CODE must be 6 digits, or empty');
if (config.swagger.enabled) {
  const { path, user, password } = config.swagger;
  if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(path) || /^(api|socket\.io)(\/|$)/.test(path)) throw new Error('SWAGGER_PATH may hold letters, digits, - _ and /, and must not begin with api or socket.io');
  if (!user !== !password || user.includes(':')) throw new Error('Set both SWAGGER_USER (without a colon) and SWAGGER_PASSWORD, or neither');
  if (production && password.length < 12) throw new Error('In production the API documentation needs SWAGGER_USER and SWAGGER_PASSWORD (at least 12 characters), or SWAGGER_ENABLED=false');
}
if (production) {
  if (config.mockPayments) throw new Error('PAYMENTS_MOCK_ENABLED is not allowed in production');
  if (config.login.testCode) throw new Error('TEST_LOGIN_CODE is not allowed in production');
  if (config.login.jwtSecret.startsWith('test-only')) throw new Error('JWT_SECRET is still the test value from .env.example');
  if (config.login.smsProvider === 'console') throw new Error('SMS_PROVIDER=console prints login codes; configure a real SMS provider');
}
