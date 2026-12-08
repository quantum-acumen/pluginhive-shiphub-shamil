import type { Shipment } from '../../../types';
import type { Pagination as PaginationType } from '../../../http)/order-apis';
import ShipmentList from './ShipmentList';
import { Pagination } from '../../../components/ui/Button/Pagination';
import { AsyncState } from '../../../components/ui/AsyncState';
import styles from './Shipment.module.css';

interface Props {
  shipments: Shipment[];
  pagination: PaginationType;
  limit: number;
  loading: boolean;
  /** true only when there is nothing to show yet */
  initialLoading: boolean;
  error?: Error | null;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  onLimitChange: (limit: number) => void;
}

export function ShipmentsSection({
  shipments, pagination, loading, initialLoading,
  error, onRetry, onPageChange, onLimitChange,
}: Readonly<Props>) {
  return (
    <section className={styles.section} aria-labelledby="shipments-heading">
      <h2 id="shipments-heading" className={styles.heading}>Shipments</h2>

      <AsyncState what="shipments" loading={initialLoading} error={error} onRetry={onRetry}>
        {shipments.length === 0 ? (
          <p className={styles.empty}>No shipments created for this order yet.</p>
        ) : (
          // dims the list during page changes instead of replacing it with a spinner
          <div className={loading ? styles.refreshing : undefined} aria-busy={loading}>
            <ShipmentList shipments={shipments} />
          </div>
        )}

        {shipments.length > 0 && (
          <Pagination
            pagination={pagination}
            count={shipments.length}
            loading={loading}
            handlePageChange={onPageChange}
            handleLimitChange={onLimitChange}
          />
        )}
      </AsyncState>
    </section>
  );
}