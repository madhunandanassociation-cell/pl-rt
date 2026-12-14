export function log(event, fields = {}) {
  const entry = { t: new Date().toISOString(), event, ...fields };
  console.log(JSON.stringify(entry));
}
