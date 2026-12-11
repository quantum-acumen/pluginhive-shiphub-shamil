
import { useRef, useEffect, useCallback } from 'react';

export function useDebouncedCallback<Args extends unknown[]>(
    callback: (...args: Args) => void,
    delay: number
) {
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const callbackRef = useRef(callback);

    // Keep the latest callback without resetting an active timer.
    useEffect(() => {
        callbackRef.current = callback;
    }, [callback]);

    // Clean up pending timer on unmount.
    useEffect(() => {
        return () => {
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
    }, []);

    const debounced = useCallback(
        (...args: Args) => {
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current);
            }

            timerRef.current = setTimeout(() => {
                timerRef.current = null;
                callbackRef.current(...args);
            }, delay);
        },
        [delay]
    );

    // Cancel a pending call.
    const cancel = useCallback(() => {
        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    return { debounced, cancel };
}
