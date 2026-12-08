import type { PickupAddress, Seller } from '../types';
import { apiRequest } from '../http/http-client';
import { idempotencyHeaders } from './shared';

const json = { 'Content-Type': 'application/json' };

// list endpoints are assumed to reply { data: [...] }, single resources reply the object itself
export const fetchSellers = async (args: { searchQuery?: string } = {}): Promise<Seller[]> => {
  const params = new URLSearchParams();
  if (args.searchQuery) params.set('search', args.searchQuery);
  const query = params.toString();
  const res = await apiRequest(query ? `/sellers?${query}` : '/sellers', { method: 'GET' });
  return res.data;
};

export const fetchSellerById = (id: string): Promise<Seller> =>
  apiRequest(`/sellers/${encodeURIComponent(id)}`, { method: 'GET' });

export const fetchSellerPickupAddresses = async (sellerId: string): Promise<PickupAddress[]> => {
  const res = await apiRequest(`/sellers/${encodeURIComponent(sellerId)}/pickup-addresses`, { method: 'GET' });
  return res.data;
};

export const createSeller = (args: Omit<Seller, 'id'> & { idempotencyKey?: string }): Promise<Seller> => {
  const { idempotencyKey, ...seller } = args;
  return apiRequest('/sellers', {
    method: 'POST',
    headers: { ...json, ...idempotencyHeaders(idempotencyKey) },
    body: JSON.stringify(seller),
  });
};

export const updateSeller = (args: { id: string; changes: Partial<Omit<Seller, 'id'>> }): Promise<Seller> =>
  apiRequest(`/sellers/${encodeURIComponent(args.id)}`, {
    method: 'PATCH',
    headers: json,
    body: JSON.stringify(args.changes),
  });