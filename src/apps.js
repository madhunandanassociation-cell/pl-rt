/**
 * App (tenant) registry, discovered from environment variables:
 *
 *   RT_JWT_SECRET_<APP>        JWT signing secret for that app   (required)
 *   RT_NOTIFY_SECRET_<APP>     shared secret for /app/notify/:app (required
 *                              for server-initiated events)
 *   RT_AI_NOTIFY_SECRET_<APP>  optional separate AI bridge secret
 *
 * <APP> becomes the app id lowercased with "_" -> "-" (POWERLOOP -> powerloop).
 *
 * Power Loop compatibility aliases (used while its PHP deployment is being
 * migrated): PL_REALTIME_JWT_SECRET, PL_POWERLOOP_NOTIFY_SECRET,
 * PL_AI_NOTIFY_SECRET register/complete the "powerloop" app automatically.
 */

export function appIdFromSuffix(suffix) {
  return String(suffix || '').toLowerCase().replace(/_/g, '-');
}

export function loadApps(env = process.env) {
  const apps = new Map();

  for (const [key, value] of Object.entries(env)) {
    const match = /^RT_JWT_SECRET_([A-Za-z0-9_]+)$/.exec(key);
    if (!match || !value) continue;
    const suffix = match[1];
    const id = appIdFromSuffix(suffix);
    apps.set(id, {
      id,
      jwtSecret: String(value),
      notifySecret: String(env[`RT_NOTIFY_SECRET_${suffix}`] || ''),
      aiNotifySecret: String(env[`RT_AI_NOTIFY_SECRET_${suffix}`] || ''),
    });
  }

  const legacyJwt = env.PL_REALTIME_JWT_SECRET;
  if (!apps.has('powerloop') && legacyJwt) {
    apps.set('powerloop', {
      id: 'powerloop',
      jwtSecret: String(legacyJwt),
      notifySecret: String(env.PL_POWERLOOP_NOTIFY_SECRET || ''),
      aiNotifySecret: String(env.PL_AI_NOTIFY_SECRET || env.PL_POWERLOOP_NOTIFY_SECRET || ''),
    });
  } else if (apps.has('powerloop')) {
    const powerloop = apps.get('powerloop');
    if (!powerloop.notifySecret) {
      powerloop.notifySecret = String(env.PL_POWERLOOP_NOTIFY_SECRET || '');
    }
    if (!powerloop.aiNotifySecret) {
      powerloop.aiNotifySecret = String(env.PL_AI_NOTIFY_SECRET || powerloop.notifySecret || '');
    }
  }

  // Every app's AI bridge defaults to its notify secret unless explicitly
  // configured. Without this, RT_* deployments (the production style) would
  // have an empty aiNotifySecret and /app/ai/notify would always return 503.
  for (const app of apps.values()) {
    if (!app.aiNotifySecret) app.aiNotifySecret = app.notifySecret;
  }

  return apps;
}
