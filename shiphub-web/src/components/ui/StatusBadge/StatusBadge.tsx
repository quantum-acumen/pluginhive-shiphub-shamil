import styles from './StatusBadge.module.css';

const VARIANTS: Record<string, string> = {
  pending: styles.pending,
  processing: styles.processing,
  shipped: styles.shipped,
  delivered: styles.delivered,
  cancelled: styles.cancelled,
};

export function StatusBadge({ status }: { status: string }) {
  const variant = VARIANTS[status.toLowerCase()] ?? styles.pending;
  return <span className={`${styles.badge} ${variant}`}>{status}</span>;
}