const NAME_RE = /^[A-Za-z0-9._:-]{1,64}$/;

export function cleanName(value) {
  const name = String(value || '').trim();
  return NAME_RE.test(name) ? name : '';
}
