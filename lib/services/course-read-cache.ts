const COURSE_READ_CACHE_TTL_MS = 300_000;
const COURSE_READ_CACHE_MAX_ENTRIES = 100;

const cache = new Map<string, { value: unknown; expiresAt: number }>();
const inflight = new Map<string, Promise<unknown>>();
let cacheGeneration = 0;

export function invalidateCourseReadCache(): void {
  cacheGeneration += 1;
  cache.clear();
  inflight.clear();
}

export async function getCachedCourseRead<T>(
  key: string,
  load: () => PromiseLike<T>
): Promise<T> {
  const entry = cache.get(key);
  if (entry && Date.now() <= entry.expiresAt) {
    cache.delete(key);
    cache.set(key, entry);
    return structuredClone(entry.value) as T;
  }
  if (entry) cache.delete(key);

  let pending = inflight.get(key) as Promise<T> | undefined;
  if (!pending) {
    const generation = cacheGeneration;
    let request: Promise<T>;
    request = Promise.resolve(load()).then((value) => {
      if (value && typeof value === 'object' && 'error' in value && value.error) {
        return value;
      }
      if (generation === cacheGeneration) {
        cache.delete(key);
        if (cache.size >= COURSE_READ_CACHE_MAX_ENTRIES) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(key, {
          value: structuredClone(value),
          expiresAt: Date.now() + COURSE_READ_CACHE_TTL_MS,
        });
      }
      return value;
    }).finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
    pending = request;
    inflight.set(key, request);
  }
  return structuredClone(await pending);
}
