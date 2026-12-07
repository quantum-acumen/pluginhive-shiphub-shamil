// import { useCallback, useEffect, useRef, useState } from 'react';

// interface AsyncState<T> {
//   data: T | undefined;
//   loading: boolean;
//   error: Error | null;
//   refetch: () => void;
// }

// /**
//  * Runs any async function (REST or GraphQL, it doesn't matter) and tracks
//  * loading / error / data. Re-runs when `deps` change or `refetch()` is called.
//  * Pass `enabled = false` to skip (e.g. while a route param is missing).
//  * Keeps the previous data while reloading, so lists don't flash empty.
//  */
// export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], enabled = true): AsyncState<T> {
//   const [data, setData] = useState<T>();
//   const [loading, setLoading] = useState(enabled);
//   const [error, setError] = useState<Error | null>(null);
//   const [tick, setTick] = useState(0);

//   const fnRef = useRef(fn);
//   fnRef.current = fn;

//   useEffect(() => {
//     if (!enabled) {
//       setLoading(false);
//       return;
//     }

//     let cancelled = false;
//     setLoading(true);
//     setError(null);

//     fnRef
//       .current()
//       .then((result) => {
//         if (!cancelled) setData(result);
//       })
//       .catch((err: unknown) => {
//         if (!cancelled) setError(err instanceof Error ? err : new Error('Request failed'));
//       })
//       .finally(() => {
//         if (!cancelled) setLoading(false);
//       });

//     return () => {
//       cancelled = true; // ignore stale responses
//     };
//     // eslint-disable-next-line react-hooks/exhaustive-deps
//   }, [...deps, enabled, tick]);

//   const refetch = useCallback(() => setTick((t) => t + 1), []);

//   return { data, loading, error, refetch };
// }


import { useCallback, useEffect, useRef, useState } from 'react';

interface Options<A extends unknown[]> {
  /**
   * Query mode: arguments to call the function with automatically.
   * Re-runs whenever their values change. `null` skips the call.
   * Leave it out for mutation mode (call `run(...)` yourself).
   */
  auto?: NoInfer<A> | null;
}

/**
 * One hook for every api function (GET, POST, PUT, PATCH, DELETE; REST or GraphQL).
 * The HTTP method lives in the api function, this only tracks loading / error / data.
 *
 *   Query:    const q = useAsync(fetchOrderById, { auto: id ? [id] : null });
 *   Mutation: const m = useAsync(createShipment); const created = await m.run({ ... });
 */
export function useAsync<T, A extends unknown[]>(fn: (...args: A) => Promise<T>, options: Options<A> = {}) {
  const { auto } = options;

  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(auto != null);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  const fnRef = useRef(fn);
  fnRef.current = fn;
  const autoRef = useRef(auto);
  autoRef.current = auto;

  const latest = useRef(0); // only the newest request may update state
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Runs the function. Resolves to the result, or undefined if it failed (error is in state). */
  const run = useCallback(async (...args: A): Promise<T | undefined> => {
    const id = ++latest.current;
    const isLatest = () => id === latest.current && mounted.current;

    setLoading(true);
    setError(null);
    try {
        const result = await fnRef.current(...args);
            if (isLatest()) setData(result);
            return result;
        } catch (err) {
            if (isLatest()) setError(err instanceof Error ? err : new Error('Request failed'));
            return undefined;
        } finally {
        if (isLatest()) setLoading(false);
    }
  }, []);

  // Query mode: re-run when the argument values change (or refetch() is called)
  const key = auto ? JSON.stringify(auto) : null;
  useEffect(() => {
    if (key === null || !autoRef.current) {
      setLoading(false);
      return;
    }
    void run(...autoRef.current);
    return () => {
      latest.current++; // drop the in-flight response if args changed
    };
  }, [key, tick, run]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  return { data, loading, error, run, refetch };
}