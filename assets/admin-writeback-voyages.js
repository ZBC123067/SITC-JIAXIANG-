export const directions = [
  { code: 'N', label: '北向', english: 'North', aliases: ['北', '北向', '北上', '北行', '向北', '往北', 'N', 'North', 'Northbound'] },
  { code: 'S', label: '南向', english: 'South', aliases: ['南', '南向', '南下', '南行', '向南', '往南', 'S', 'South', 'Southbound'] },
  { code: 'E', label: '东向', english: 'East', aliases: ['东', '东向', '东行', '向东', '往东', '東', '東向', '東行', '向東', '往東', 'E', 'East', 'Eastbound'] },
  { code: 'W', label: '西向', english: 'West', aliases: ['西', '西向', '西行', '向西', '往西', 'W', 'West', 'Westbound'] },
  { code: '', label: '不限', english: 'Any direction', aliases: ['不限', 'any', 'anydirection', 'all'] },
];

export const directionWord = input => input.normalize('NFKC').trim().toLowerCase().replace(/[\s-]+/g, '');
export function directionCode(input) {
  const word = directionWord(input);
  if (!input.trim()) return '';
  return directions.find(entry => entry.aliases.some(alias => directionWord(alias) === word))?.code ?? null;
}

export const vesselName = input => input.trim().toUpperCase().replace(/\s+/g, ' ');
export const validVessel = name => /^[\p{L}\p{N}][\p{L}\p{N} .-]{0,39}$/u.test(name);
export const validVoyage = voyage => /^[A-Z0-9][A-Z0-9-]{0,11}$/i.test(voyage);
export const voyageKey = item => `${item.vesselName}|${item.voyage}|${item.leg}`;

export function voyagePairs(dataset) {
  const legs = Object.values(dataset?.schedules || {}).flat().flatMap(row => row?.legs || []);
  const pairs = new Map();
  for (const entry of legs) {
    if (typeof entry?.vessel !== 'string' || typeof entry.voyage !== 'string') continue;
    const name = vesselName(entry.vessel);
    const trip = entry.voyage.trim().toUpperCase();
    if (!validVessel(name) || !validVoyage(trip) || name === 'TBN' || name === 'TBA') continue;
    const combined = /^(\d+)([NSEW])$/.exec(trip);
    const record = { vesselName: name, voyage: combined?.[1] || trip, leg: combined?.[2] || '' };
    pairs.set(voyageKey(record), record);
  }
  return [...pairs.values()];
}

export function rememberVoyage(history, criteria, count, searchedAt = new Date().toISOString()) {
  return [{ ...criteria, count, searchedAt }, ...history.filter(record => voyageKey(record) !== voyageKey(criteria))].slice(0, 12);
}

export function loadVoyageHistory(storageKey) {
  if (!storageKey) return [];
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return rows.filter(row => typeof row?.vesselName === 'string' && validVessel(row.vesselName) &&
      typeof row.voyage === 'string' && validVoyage(row.voyage) && ['', 'N', 'S', 'E', 'W'].includes(row.leg) &&
      Number.isSafeInteger(row.count) && row.count >= 0 && Number.isFinite(Date.parse(row.searchedAt))).slice(0, 12);
  } catch {
    return [];
  }
}

export async function loadVoyageCatalog(client, signal) {
  if (client) {
    try {
      const { data } = await client.rpc('get_public_dataset').abortSignal(signal);
      const pairs = voyagePairs(data?.data || data);
      if (pairs.length || signal.aborted) return pairs;
    } catch {
      if (signal.aborted) return [];
    }
  }
  try {
    const response = await fetch('./data/fallback-public.json?v=shanghai-1', { signal });
    return response.ok ? voyagePairs(await response.json()) : [];
  } catch {
    return [];
  }
}
