// The API stores percentages. A raw 0/1 flag is only possible on a legacy socket event.
export function waterPercent(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (['low', 'empty', 'refill', 'danger'].includes(raw)) return 10;
  if (['normal', 'ok', 'full', 'high'].includes(raw)) return 85;
  if (!/^\d+(?:\.\d+)?\s*%?$/.test(raw)) return null;
  const number = Number(raw.replace('%', ''));
  return number <= 100 ? number : null;
}

export function liveWaterPercent(data) {
  if (data.waterPercent != null) return waterPercent(data.waterPercent);
  const raw = data.water ?? data.waterLevel;
  if (String(raw).trim() === '1') return 85;
  if (String(raw).trim() === '0') return 10;
  return waterPercent(raw);
}

export function isWaterAlert(value) {
  const percent = waterPercent(value);
  return percent != null && percent <= 20;
}

export function getWaterLabel(value) {
  const percent = waterPercent(value);
  if (percent == null) return 'Unavailable';
  return percent <= 20 ? 'Low' : 'Normal';
}
