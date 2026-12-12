
import { useEffect } from 'react';
import type { SellerItem } from '@/types/seller.types';
import { TrackingTimeline } from './TrackingTimeline';
import styles from './ShipmentHistoryModal.module.css';

interface ShipmentHistoryModalProps {
  item: SellerItem;
  onClose: () => void;
  loading?: boolean;
}

export function ShipmentHistoryModal({
    item,
    onClose,
    loading = false,
}: ShipmentHistoryModalProps) {
    const shipment = item.shipment;

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            onClose();
        }
        };

        document.addEventListener('keydown', handleKeyDown);

        return () => {
        document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const isBookingPending =
        shipment?.status === 'BOOKING_PENDING';

  return (
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shipment-modal-title"
        aria-busy={loading}
      >
        <header className={styles.header}>
          <div>
            <h2 id="shipment-modal-title">
              Shipment history
            </h2>
            <p>
              {item.name} · {item.item_id}
            </p>
          </div>

          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close shipment history"
          >
            &times;
          </button>
        </header>

        <div className={styles.content}>
          {loading ? (
            <div className={styles.state}>
              <span className={styles.spinner} />
              <p>Loading shipment details...</p>
            </div>
          ) : !shipment ? (
            <div className={styles.state}>
              <span className={styles.stateIcon}>📦</span>
              <h3>Couldn't retrieve shipment yet</h3>
              <p>
                Shipment tracking information will appear here
                after a shipping label is purchased.
              </p>
            </div>
          ) : (
            <>
              <div className={styles.summary}>
                <div className={styles.summaryHeader}>
                  <div>
                    <span className={styles.muted}>
                      Shipment status
                    </span>

                    <h3>{shipment.status?.replaceAll('_', ' ')}</h3>
                  </div>

                  <span
                    className={`${styles.status} ${
                      isBookingPending
                        ? styles.pending
                        : shipment.status === 'FAILED' ||
                            shipment.status === 'CANCELLED'
                          ? styles.failed
                          : shipment.status === 'DELIVERED'
                            ? styles.delivered
                            : styles.active
                    }`}
                  >
                    {isBookingPending ? 'Pending' : shipment.status.replaceAll('_', ' ')}
                  </span>
                </div>

                <div className={styles.details}>
                  <div>
                    <span>Carrier</span>
                    <strong>{shipment.carrier}</strong>
                  </div>

                  <div>
                    <span>Tracking number</span>
                    <strong>
                      {shipment.trackingNumber || 'Not available'}
                    </strong>
                  </div>

                  <div>
                    <span>Shipment reference</span>
                    <strong>{shipment.shipmentReference}</strong>
                  </div>

                  <div>
                    <span>Carrier status</span>
                    <strong>
                      {shipment.carrierStatus || 'Not available'}
                    </strong>
                  </div>
                </div>

                {shipment.labelUrl && (
                  <a
                    href={shipment.labelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.labelLink}
                  >
                    Download shipping label
                  </a>
                )}
              </div>

              <div className={styles.history}>
                <h3>Tracking history</h3>

                {isBookingPending && (
                  <p className={styles.notice}>
                    Your shipment is being booked. Tracking updates
                    will appear here once the carrier processes it.
                  </p>
                )}

                <TrackingTimeline
                  events={shipment.trackingEvents ?? []}
                />
              </div>
            </>
          )}
        </div>

        <footer className={styles.footer}>
          <button
            type="button"
            onClick={onClose}
            className={styles.closeAction}
          >
            Close
          </button>
        </footer>
      </section>
    </div>
  );
}
