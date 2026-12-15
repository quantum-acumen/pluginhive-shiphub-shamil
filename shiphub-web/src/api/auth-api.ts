import { apiRequest } from "@/http/http-client";

import type {
  LoginResponse,
  RefreshResponse,
  User,
} from "../types/auth.types";

const json = {
  "Content-Type": "application/json",
};

export const loginRequest = (args: {
  email: string;
  password: string;
}): Promise<LoginResponse> =>
  apiRequest("/auth/login", {
    method: "POST",
    headers: json,
    credentials: "include",
    body: JSON.stringify(args),
  });

export const refreshRequest = (): Promise<RefreshResponse> => 
  apiRequest("/auth/refresh", {
    method: "POST",
    credentials: "include",
  });

export const fetchCurrentUser = ( accessToken: string ): Promise<{ data: { user: User } }> =>
    apiRequest("/auth/me", {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}`,},
});

export const logoutRequest = (): Promise<{
  success: boolean;
  message: string;
}> =>
  apiRequest("/auth/logout", {
    method: "POST",
    credentials: "include",
  });

export const getPublicKey = (): Promise<{publicKey: string}> =>
  apiRequest("/auth/public-key", {
    method: "POST",
    headers: json,
    credentials: "include",
  })