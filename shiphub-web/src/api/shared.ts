export type Pagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type Paged<T> = Pagination & { data: T[] };

/** GraphQL treats "no filter" as null/omitted, not an empty string */
export const orNull = <T extends string>(v: T | ''): T | null => (v === '' ? null : v);

export const idempotencyHeaders = (key?: string): Record<string, string> | undefined =>
  key ? { 'Idempotency-Key': key } : undefined;

export type ServerPage<T> = { data: T[]; pageInfo: Pagination };
export const fromPage = <T>({ data, pageInfo }: ServerPage<T>): Paged<T> => ({ ...pageInfo, data });
