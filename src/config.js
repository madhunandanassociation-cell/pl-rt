export const SOCKET_PATH = '/app/socket.io';

const DEFAULT_ORIGINS = [
  'https://themidwayjourney.org',
  'https://www.themidwayjourney.org',
  'https://pl.themidwayjourney.org',
  'https://rt.themidwayjourney.org',
  'https://localhost',
  'capacitor://localhost',
  'http://tauri.localhost',
];

export function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function loadConfig(env = process.env) {
  const extraOrigins = splitList(env.PL_REALTIME_ALLOWED_ORIGINS);
  return {
    nodeEnv: env.NODE_ENV || 'development',
    port: Number(env.PORT || 4100),
    jwtSecret: env.PL_REALTIME_JWT_SECRET || '',
    notifySecret: env.PL_POWERLOOP_NOTIFY_SECRET || '',
    aiNotifySecret: env.PL_AI_NOTIFY_SECRET || env.PL_POWERLOOP_NOTIFY_SECRET || '',
    teamId: env.PL_REALTIME_TEAM_ID || 'default',
    allowedOrigins: [...new Set([...DEFAULT_ORIGINS, ...extraOrigins])],
  };
}
