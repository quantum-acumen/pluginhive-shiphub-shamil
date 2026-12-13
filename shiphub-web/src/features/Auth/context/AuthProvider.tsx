import {
    useCallback,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from 'react';

import type { User } from '@/types/auth.types';
import { setAuthHandlers } from '@/http/auth-session';

import {
    loginRequest,
    logoutRequest,
    refreshRequest,
    fetchCurrentUser,
} from '../../../api/auth-api';

import {
    AuthContext,
    type AuthContextValue,
} from './AuthContext';

// Prevent duplicate refresh requests, including React StrictMode.
let refreshPromise: Promise<string> | null = null;

export function AuthProvider({
    children,
}: {
    children: ReactNode;
}) {
    const [user, setUser] = useState<User | null>(null);
    const [accessToken, setAccessToken] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    const refreshSession = useCallback(async () => {
        if (!refreshPromise) {
            refreshPromise = refreshRequest()
                .then((response) => response.data.accessToken)
                .finally(() => {
                    refreshPromise = null;
                });
        }

        const token = await refreshPromise;

        setAccessToken(token);

        return token;
    }, []);

    // Restore session when application starts.
    useEffect(() => {
        let cancelled = false;

        async function initializeAuth() {
            try {
                const token = await refreshSession();
                const { data } = await fetchCurrentUser(token);
                const currentUser = data?.user;

                if (!cancelled) {
                    setUser(currentUser);
                }
            } catch {
                if (!cancelled) {
                    setUser(null);
                    setAccessToken(null);
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        }

        initializeAuth();

        return () => {
            cancelled = true;
        };
    }, [refreshSession]);

    const login = useCallback(
        async (email: string, password: string) => {
            const response = await loginRequest({ email, password });

            setUser(response.data.user);
            setAccessToken(response.data.accessToken);

            return response.data.user;
        },
        []
    );

    // Lets the GraphQL client refresh an expired token and end the session.
    useEffect(() => {
        setAuthHandlers({
            refresh: refreshSession,
            onSessionExpired: () => {
                setUser(null);
                setAccessToken(null);
            },
        });

        return () => setAuthHandlers(null);
    }, [refreshSession]);

    const logout = useCallback(async () => {
        try {
            await logoutRequest();
        } finally {
            // Clear frontend authentication even if the request fails.
            setUser(null);
            setAccessToken(null);
        }
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({
            user,
            accessToken,
            loading,
            isAuthenticated: Boolean(user && accessToken),
            login,
            logout,
            refreshSession,
        }),
        [user, accessToken, loading, login, logout, refreshSession]
    );

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
}