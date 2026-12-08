export type Role = "ADMIN" | "SELLER";

export interface User {
  userId: number;
  email: string;
  role: Role;
  sellerId: number | null;
  sellerName: string | null;
  adminId: number | null;
}

export interface LoginResponse {
  success: boolean;
  message: string;
  data: {
    user: User;
    accessToken: string;
  };
}

export interface RefreshResponse {
  success: boolean;
  message: string;
  data: {
    accessToken: string;
  };
}