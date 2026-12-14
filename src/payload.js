const FLAGS = ['collections', 'payments', 'sops', 'reports', 'chat', 'todo', 'log', 'restore'];

export function sanitizePayload(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;

  for (const flag of FLAGS) {
    if (raw[flag]) out[flag] = true;
  }

  if (Array.isArray(raw.months)) {
    const months = [...new Set(
      raw.months
        .map((month) => String(month))
        .filter((month) => /^\d{4}-\d{2}$/.test(month)),
    )].slice(0, 36);
    if (months.length) out.months = months;
  }

  return out;
}
