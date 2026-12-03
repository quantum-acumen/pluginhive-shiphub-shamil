import { useEffect, useState } from 'react';
import type { Order } from '../types.ts';
import { fetchOrderById } from '../http/order-apis.ts';

type Props = {
    orderId: string;
    onClose: () => void;
};

export default function OrderDetailModal({ orderId, onClose }: Props) {
    const [order, setOrder] = useState<Order | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
             setLoading(true);
            try {
                const res = await fetchOrderById(orderId);
                if (cancelled) return;
                setOrder(res.data);
            } catch (error) {
                setError(error instanceof Error ? error.message : 'Something went wrong');
            }
            setLoading(false);
        };

        void load();
        return () => { cancelled = true; };
    }, [orderId]);

    // Close on Escape
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="detail-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="detail-modal-title"
                onClick={e => e.stopPropagation()}
            >
                <div className="detail-modal-header">
                    <h2 id="detail-modal-title" className="detail-modal-title">
                        Order {orderId}
                    </h2>
                    <button className="detail-modal-close" onClick={onClose} aria-label="Close">
                        ×
                    </button>
                </div>

                {loading && <p>Loading...</p>}
                {error && <p>Something went wrong: {error}</p>}

                {!loading && !error && order && (
                    <dl className="order-detail-list">
                        <div className="order-detail-row">
                            <dt>Customer</dt>
                            <dd>{order.customer}</dd>
                        </div>
                        <div className="order-detail-row">
                            <dt>Product</dt>
                            <dd>{order.product}</dd>
                        </div>
                        <div className="order-detail-row">
                            <dt>Status</dt>
                            <dd>
                                <span className={`status-badge status-${order?.status?.toLowerCase()}`}>
                                    {order.status}
                                </span>
                            </dd>
                        </div>
                    </dl>
                )}

                <div className="modal-actions">
                    <button className="btn-primary" onClick={onClose}>Close</button>
                </div>
            </div>
        </div>
    );
}