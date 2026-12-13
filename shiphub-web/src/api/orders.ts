import type { Priority, Order, OrderStatus, OrderSummary, NewOrder } from '../types';
import { graphqlRequest } from '../http/graphql-client';
import { ORDERS_QUERY, ORDER_QUERY} from '../graphql/orders/queries';
import { CREATE_ORDER, UPDATE_ORDER_STATUS } from '../graphql/orders/mutations'; 
import { orNull, idempotencyHeaders, fromPage, type ServerPage, type Paged } from './shared';

export type ItemStatusCount = { status: string; count: number };

export const fetchOrders = async (args: {
    status: OrderStatus | '';
    searchQuery: string;
    priority: Priority | '';
    page: number;
    limit: number;
}, accessToken: string): Promise<Paged<OrderSummary> & { itemStatusCounts: ItemStatusCount[] }> => {
	const res = await graphqlRequest<{ orders: ServerPage<OrderSummary> & { itemStatusCounts: ItemStatusCount[] } }>(ORDERS_QUERY, {
		status: orNull(args.status),
		search: orNull(args.searchQuery),
		priority: orNull(args.priority),
		page: args.page,
		limit: args.limit,
	}, accessToken);
	return { ...fromPage(res.orders), itemStatusCounts: res.orders.itemStatusCounts };
};

export const fetchOrderById = async (id: string, accessToken: string): Promise<Order> => {
	const res = await graphqlRequest<{ order: Order | null }>(ORDER_QUERY, { id }, accessToken);
	if (!res.order) throw new Error(`Order ${id} not found`);
	return res.order;
};

export const updateOrderStatus = async (args: { id: string; status: OrderStatus }, accessToken: string) => {
	const res = await graphqlRequest<{ updateOrderStatus: Pick<Order, 'status'> }>(
        UPDATE_ORDER_STATUS, 
        args,
        accessToken
    );
	return res.updateOrderStatus;
};

export const createOrder = async ({
	customer,
	items,
	priority,
	idempotencyKey,
    note
}: NewOrder, accessToken: string) => {
	const res = await graphqlRequest<{ createOrder: Order }>(
		CREATE_ORDER,
		{ input: { customer, items, priority, note } },
        accessToken,
		{ headers: idempotencyHeaders(idempotencyKey) },
	);
	return res.createOrder;
};
