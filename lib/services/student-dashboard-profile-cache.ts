const STUDENT_DASHBOARD_PROFILE_CACHE_TTL_MS = 90_000;
const STUDENT_DASHBOARD_PROFILE_CACHE_MAX_ENTRIES = 64;

type DashboardConsultant = {
  student_id: string;
  consultant_id: string | null;
  consultant_name: string | null;
};

const cache = new Map<string, { rows: DashboardConsultant[]; expiresAt: number }>();
const inflight = new Map<string, Promise<DashboardConsultant[]>>();
let cacheGeneration = 0;

export function invalidateStudentDashboardProfileCache(): void {
  cacheGeneration += 1;
  cache.clear();
  inflight.clear();
}

export async function getCachedDashboardConsultants(
  key: string,
  load: () => Promise<DashboardConsultant[]>
): Promise<DashboardConsultant[]> {
  const entry = cache.get(key);
  if (entry && Date.now() <= entry.expiresAt) {
    cache.delete(key);
    cache.set(key, entry);
    return structuredClone(entry.rows);
  }
  if (entry) cache.delete(key);

  let pending = inflight.get(key);
  if (!pending) {
    const generation = cacheGeneration;
    let request: Promise<DashboardConsultant[]>;
    request = load().then((rows) => {
      if (generation === cacheGeneration) {
        cache.delete(key);
        if (cache.size >= STUDENT_DASHBOARD_PROFILE_CACHE_MAX_ENTRIES) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(key, {
          rows: structuredClone(rows),
          expiresAt: Date.now() + STUDENT_DASHBOARD_PROFILE_CACHE_TTL_MS,
        });
      }
      return rows;
    }).finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
    pending = request;
    inflight.set(key, request);
  }
  return structuredClone(await pending);
}
