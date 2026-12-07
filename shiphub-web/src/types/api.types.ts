export interface ApiErrorBody {
  error: string;
  details?: string | Record<string, string> | null;
  fields?: Record<string, string> | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
