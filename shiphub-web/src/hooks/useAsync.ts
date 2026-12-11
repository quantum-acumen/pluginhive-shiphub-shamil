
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
 * One hook for API functions (GET, POST, PUT, PATCH, DELETE).
 *
 * Query:
 *   const q = useAsync(fetchOrderById, { auto: id ? [id] : null });
 *
 * Mutation:
 *   const m = useAsync(createShipment);
 *   const created = await m.run({ ... });
 */
export function useAsync<T, A extends unknown[]>(
    fn: (...args: A) => Promise<T>,
    options: Options<A> = {}
) {
    const { auto } = options;

    const [data, setData] = useState<T>();
    const [loading, setLoading] = useState(auto != null);
    const [error, setError] = useState<Error | null>(null);
    const [tick, setTick] = useState(0);

    const fnRef = useRef(fn);
    const autoRef = useRef(auto);

    const latest = useRef(0);
    const mounted = useRef(true);

    // Synchronize refs after render, not during render.
    useEffect(() => {
        fnRef.current = fn;
    }, [fn]);

    useEffect(() => {
        autoRef.current = auto;
    }, [auto]);

    // Track component lifecycle.
    useEffect(() => {
        mounted.current = true;

        return () => {
            mounted.current = false;
        };
    }, []);

    /**
     * Executes a request with request ID and optional effect validity.
     */
    const execute = useCallback(
        async (
            id: number,
            args: A,
            isActive: () => boolean = () => true
        ): Promise<T | undefined> => {
            const isLatest = () =>
                id === latest.current &&
                mounted.current &&
                isActive();

            setLoading(true);
            setError(null);

            try {
                const result = await fnRef.current(...args);

                if (isLatest()) {
                    setData(result);
                }

                return result;
            } catch (err) {
                if (isLatest()) {
                    setError(
                        err instanceof Error
                            ? err
                            : new Error('Request failed')
                    );
                }

                return undefined;
            } finally {
                if (isLatest()) {
                    setLoading(false);
                }
            }
        },
        []
    );

    /**
     * Mutation mode: manually execute a request.
     */
    const run = useCallback(
        (...args: A): Promise<T | undefined> => {
            const id = ++latest.current;

            return execute(id, args);
        },
        [execute]
    );

    // Query mode: rerun when argument values change.
    const key = auto == null ? null : JSON.stringify(auto);

    useEffect(() => {
        const args = autoRef.current;

        if (key === null || args == null) {
            return;
        }

        const requestId = ++latest.current;
        let active = true;

        void execute(requestId, args, () => active);

        return () => {
            // Invalidate this effect's request without mutating shared refs.
            active = false;
        };
    }, [key, tick, execute]);

    const refetch = useCallback(() => {
        setTick((current) => current + 1);
    }, []);

    return {
        data,
        loading,
        error,
        run,
        refetch,
    };
}
