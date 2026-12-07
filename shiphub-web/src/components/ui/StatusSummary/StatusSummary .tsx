import type { Order, OrderSummary } from '../../../types';
import styles from './StatusSummary.module.css';

export function StatusSummary({ orders }: { orders: OrderSummary[] }) {
  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);

  return (
    <ul className={styles.summary} aria-label="Order counts">
      <li className={styles.count}>
        Total <strong>{orders.length}</strong>
      </li>
      {[...counts].map(([status, count]) => (
        <li key={status} className={styles.count}>
          {status} <strong>{count}</strong>
        </li>
      ))}
    </ul>
  );
}