import { logger } from "../../lib/logger.js";
import { findOrderById } from "../../repositories/order.repository.js";

/**
 * Order rooms are per seller, so a multi-seller order never leaks one
 * seller's item updates to another.
 */
export function orderRoom(orderId, sellerId) {
  return `order:${orderId}:seller:${sellerId}`;
}

/** True when the seller owns at least one item in the order. */
export function canSubscribeToOrder(order, sellerId) {
  if (!order || !sellerId) return false;
  return (order.items ?? []).some((item) => String(item.sellerId) === String(sellerId));
}

export function registerItemHandlers(io, socket) {
  const rawSellerId = socket.user?.sellerId ?? socket.user?.id ?? socket.user?.sub;
  const sellerId = rawSellerId === null || rawSellerId === undefined ? null : String(rawSellerId);

  socket.on('seller:items:subscribe', (ack) => {
    if (!sellerId) {
      logger.warn(
        `[Socket] Subscribe rejected for ${socket.id}: missing sellerId on socket.user`,
        socket.user
      );
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Missing sellerId in auth context' });
      }
      return;
    }

    const room = `seller:${sellerId}`;
    socket.join(room);

    logger.debug(`[Socket] ${socket.id} subscribed to ${room} | Active rooms:`, [...socket.rooms]);

    if (typeof ack === 'function') {
      ack({ ok: true, room });
    }
  });

  socket.on('seller:items:unsubscribe', (ack) => {
    if (!sellerId) return;

    const room = `seller:${sellerId}`;
    socket.leave(room);

    logger.debug(`[Socket] ${socket.id} unsubscribed from ${room}`);

    if (typeof ack === 'function') {
      ack({ ok: true, room });
    }
  });

  // Room for individual order detail pages
  socket.on('order:subscribe', async (orderId, ack) => {
    if (typeof orderId !== 'string' || !orderId.trim()) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Invalid orderId' });
      }
      return;
    }

    // Only a seller with an item in this order may join its room.
    let order = null;
    try {
      order = await findOrderById(orderId.trim()).lean();
    } catch (error) {
      logger.warn(`[Socket] order lookup failed for ${orderId}`, error);
    }

    if (!canSubscribeToOrder(order, sellerId)) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Order not found' });
      }
      return;
    }

    const room = orderRoom(orderId.trim(), sellerId);
    socket.join(room);

    logger.debug(`[Socket] ${socket.id} subscribed to ${room}`);

    if (typeof ack === 'function') {
      ack({ ok: true, room });
    }
  });

  socket.on('order:unsubscribe', (orderId, ack) => {
    if (typeof orderId !== 'string' || !orderId.trim()) return;

    const room = orderRoom(orderId.trim(), sellerId);
    socket.leave(room);

    logger.debug(`[Socket] ${socket.id} unsubscribed from ${room}`);

    if (typeof ack === 'function') {
      ack({ ok: true, room });
    }
  });
}
