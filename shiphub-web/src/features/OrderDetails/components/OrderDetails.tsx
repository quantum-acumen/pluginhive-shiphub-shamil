import { useParams } from 'react-router-dom';
import { AsyncState } from '@/components/ui/AsyncState/index';
import { OrderItems } from './OrderItems';
import styles from './OrderDetails.module.css';
import { useAuth } from '@/hooks/useAuth';
import { fetchOrderById } from '@/api/orders';
import { useAsync } from '@/hooks/useAsync';

export function OrderDetails() {
  const { id } = useParams<{ id: string }>();

  const { accessToken } = useAuth();

  const orderQuery = useAsync(fetchOrderById, {
      auto: [id!, accessToken!],
    });

  const order = orderQuery.data ?? null;

  if (!id) {
    return <p className={styles.notFound}>No order selected.</p>;
  }

  return (
    <div className={styles.page}>
      <AsyncState
        what="order"
        loading={orderQuery.loading && !order}
        error={orderQuery.error}
        onRetry={orderQuery.refetch}
      >
        {!order ? (
          <p className={styles.notFound}>Order {id} was not found.</p>
        ) : (
          <>
            <header className={styles.summary}>
              <div>
                <h1 className={styles.title}>{order.id}</h1>
                <p className={styles.meta}>
                  {order.customer} · {order.channel} · {order.priority} priority
                </p>
              </div>

              <div className={styles.actions}>
              </div>
            </header>

            <OrderItems items={order.items} />
          </>
        )}
      </AsyncState>
    </div>
  );
}