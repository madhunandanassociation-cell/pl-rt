const DEFAULT_ORIGINS = [
  'https://themidwayjourney.org',
  'https://www.themidwayjourney.org',
  'https://pl.themidwayjourney.org',
  'https://rt.themidwayjourney.org',
  'https://localhost',
  'capacitor://localhost',
  'http://tauri.localhost',
];

export const DEFAULT_SOCKET_PATH = '/app/socket.io';

export function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

// Normalizes RT_BASE_PATH to "" or "/prefix" (no trailing slash). Returns ""
// for invalid values so the service always boots at a safe default.
export function normalizeBasePath(value) {
  const raw = String(value || '').trim();
  if (!raw || raw === '/') return '';
  const clean = '/' + raw.replace(/^\/+|\/+$/g, '');
  return /^(\/[A-Za-z0-9._-]+)+$/.test(clean) ? clean : '';
}

export function socketPathFor(basePath) {
  return `${basePath}${DEFAULT_SOCKET_PATH}`;
}

export function loadConfig(env = process.env) {
  const extraOrigins = splitList(env.PL_REALTIME_ALLOWED_ORIGINS || env.RT_ALLOWED_ORIGINS);
  return {
    nodeEnv: env.NODE_ENV || 'development',
    port: Number(env.PORT || 3000),
    teamIdDefault: env.PL_REALTIME_TEAM_ID || 'default',
    basePath: normalizeBasePath(env.RT_BASE_PATH),
    allowedOrigins: [...new Set([...DEFAULT_ORIGINS, ...extraOrigins])],
  };
}
