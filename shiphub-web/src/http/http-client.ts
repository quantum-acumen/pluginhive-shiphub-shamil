import {ENV} from '../config/env';
import { getAuthHandlers } from './auth-session';

export class HttpRequestError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.name = 'HttpRequestError';
        this.status = status;
    }
}

export async function apiRequest(endpoint: string, options :RequestInit = {}) {
    const defaultHeaders = {
        'Content-Type': 'application/json',
    };

    // use ENV.API_URL as the base URL for the API
    const response = await fetch(`${ENV.API_URL}${endpoint}`, {
        credentials: 'include',
        ...options,
        headers: {
        ...defaultHeaders,
        ...options.headers,
        },
    });

    // Automatically throw if the response isn't OK so try/catch blocks catch it
    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new HttpRequestError(
            errorData.message || `HTTP error! Status: ${response.status}`,
            response.status
        );
    }

    // Return JSON if available, otherwise return null
    return response.status !== 204 ? response.json() : null;
}


const withToken = (options: RequestInit, token: string): RequestInit => ({
  ...options,
  headers: { ...options.headers, Authorization: `Bearer ${token}` },
});

export async function authRequest(endpoint: string, accessToken: string, options: RequestInit = {}) {
  try {
    return await apiRequest(endpoint, withToken(options, accessToken));
  } catch (err) {
    const auth = getAuthHandlers();
    if (!(err instanceof HttpRequestError) || err.status !== 401 || !auth) throw err;

    let token: string;
    try {
      token = await auth.refresh();
    } catch {
      auth.onSessionExpired();
      throw err;
    }
    return apiRequest(endpoint, withToken(options, token));   // retry once
  }
}