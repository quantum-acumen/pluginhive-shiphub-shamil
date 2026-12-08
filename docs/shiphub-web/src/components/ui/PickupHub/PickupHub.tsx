import type { PickupAddress } from '@/types/seller.types';
import styles from './PickupHub.module.css';

export function PickupHub({ hub }: { hub: PickupAddress }) {
  return (
    <address className={styles.hub}>
      <span className={styles.city}>
        {hub.city} <span className={styles.label}>({hub.label})</span>
      </span>
      <span className={styles.line}>{hub.address}</span>
      <span className={styles.line}>PIN {hub.pincode}</span>
    </address>
  );
}