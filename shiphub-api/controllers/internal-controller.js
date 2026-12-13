import { getIO } from '../config/socket.js';
import { orderRoom } from '../sockets/handlers/item-handler.js';

export function handleItemUpdatedEvent(req, res, next) {
    try {
        const { sellerId, orderId, item } = req.body ?? {};

        if (!item?.item_id) {
            return res.status(400).json({
                error: 'Invalid payload: item.id and item.status are required',
            });
        }
        const io = getIO();

        // 1. Notify the seller's live orders dashboard
        if (sellerId) {
            io.to(`seller:${sellerId}`).emit('seller:item:updated', item);
        }

        // 2. Notify this seller's view of the order details page
        if (orderId && sellerId) {
            io.to(orderRoom(orderId, sellerId)).emit('order:item:updated', item);
        }

        return res.status(204).end();
    } catch (err) {
        next(err);
    }
}
