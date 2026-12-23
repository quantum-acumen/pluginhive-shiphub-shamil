import { config } from "../../core/config/config.js";
import { logger } from "../../core/observability/logger.js";
import { CORRELATION_HEADER, getCorrelationId } from "../../core/observability/correlation-context.js";

/**
 * Notifies shiphub-api over the internal Docker network to broadcast a
 * real-time WebSocket update after an order item status changes.
 *
 * Non-throwing by design: DB state is already committed before this runs.
 */
export async function notifyItemUpdated({ sellerId, orderId, item }) {
    const API_INTERNAL_URL = config.apiUrl;
    const INTERNAL_API_KEY = config.apiInternalKey;

    if (!INTERNAL_API_KEY) {
        logger.warn('[SocketNotify] INTERNAL_API_KEY is not set; skipping WebSocket notification');
        return;
    }

    if (!item?.id || !item?.status) {
        logger.warn('[SocketNotify] Missing item.id or item.status; skipping notification');
        return;
    }

    try {
        const response = await fetch(`${API_INTERNAL_URL}/internal/events/item-updated`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-internal-key': INTERNAL_API_KEY,
                // Keep the worker's correlation ID so the API's log line for
                // this call matches the rest of the request.
                ...(getCorrelationId() && { [CORRELATION_HEADER]: getCorrelationId() }),
            },
            body: JSON.stringify({
                sellerId: sellerId ? String(sellerId) : undefined,
                orderId: orderId ? String(orderId) : undefined,
                item: {
                    item_id: String(item.id),
                    id: String(item.id),
                    status: item.status,
                    ...(item.trackingNumber && { trackingNumber: item.trackingNumber }),
                    updatedAt: item.updatedAt ?? new Date().toISOString(),
                },
            }),
            signal: AbortSignal.timeout(3000),
        });

        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            logger.error(
                `[SocketNotify] Failed (${response.status} ${response.statusText}): ${errorText}`
            );
        }
    } catch (err) {
        logger.error('[SocketNotify] Error reaching shiphub-api:', err.message);
    }
}
