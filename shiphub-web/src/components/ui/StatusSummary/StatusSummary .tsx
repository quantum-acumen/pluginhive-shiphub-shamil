import styles from './StatusSummary.module.css';

type ItemStatusCount = { status: string; count: number };

// Counts come from the server for ALL matching orders, not just the current page.
export function StatusSummary({
    totalLabel = 'ORDERS',
    totalOrders,
    itemCounts,
}: {
    totalLabel?: string;
    totalOrders: number;
    itemCounts: ItemStatusCount[];
}) {
  return (
    <ul className={styles.summary} aria-label="Order and item counts">
      <li className={styles.count}>
        {totalLabel} <strong>{totalOrders}</strong>
      </li>
      {itemCounts.map(({ status, count }) => (
        <li key={status} className={styles.count}>
          {status.replaceAll('_', ' ')} <strong>{count}</strong>
        </li>
      ))}
    </ul>
  );
}
