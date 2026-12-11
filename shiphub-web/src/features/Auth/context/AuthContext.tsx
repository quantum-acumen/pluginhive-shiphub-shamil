import { createContext } from 'react';

import type { User } from '@/types/auth.types';

export interface AuthContextValue {
    user: User | null;
    accessToken: string | null;
    loading: boolean;
    isAuthenticated: boolean;

    login: (email: string, password: string) => Promise<User>;
    logout: () => Promise<void>;
    refreshSession: () => Promise<string>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);