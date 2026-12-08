import { useCallback, useEffect, useRef, useState } from 'react';
import { graphqlRequest } from '../http/graphql-client.ts';

interface QueryState<TData> {
  data: TData | undefined;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

/**
 * Runs a query whenever `variables` change.
 * Pass `null` as variables to skip (e.g. while the route id is missing).
 * Keeps the previous data while refetching, so lists don't flash empty.
 */
export function useGraphQLQuery<TData, TVars extends Record<string, unknown>>(
  query: string,
  variables: TVars | null,
): QueryState<TData> {
  const [data, setData] = useState<TData>();
  const [loading, setLoading] = useState(variables !== null);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  // stable dependency: re-run only when the variable *values* change
  const key = variables === null ? null : JSON.stringify(variables);
  const varsRef = useRef(variables);
  varsRef.current = variables;

  useEffect(() => {
    if (key === null) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    graphqlRequest<TData, TVars>(query, varsRef.current as TVars)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err : new Error('Request failed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true; // ignore stale responses (id/page changed or unmounted)
    };
  }, [query, key, tick]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  return { data, loading, error, refetch };
}