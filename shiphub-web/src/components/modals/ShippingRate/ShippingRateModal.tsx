import { useMemo, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { Modal } from '../Modal/Modal';
import { AsyncState } from '@/components/ui/AsyncState/AsyncState';
import { Button } from '@/components/ui/Button/Button';
import { getShippingRates, purchaseShippingLabel } from '@/api/shipping';
import type { CarrierRate, ShippingLabel } from '@/types/shipping.types';
import type { SellerItem } from '@/types/seller.types';
import styles from './ShippingRateModal.module.css';
import { ItemStatus } from '@/types';

type Props = Readonly<{
  item: SellerItem;
  onClose: () => void;
  onPurchased: (item_id: string, status: ItemStatus) => void;      // parent refetches the list
}>;

const formatPrice = (paise: number, currency: string) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(paise / 100);

const formatDays = (min: number | null, max: number | null) => {
  if (min == null && max == null) return '—';
  if (min === max || max == null) return `${min} days`;
  if (min == null) return `${max} days`;
  return `${min}–${max} days`;
};

export function ShippingRatesModal({ item, onClose, onPurchased }: Props) {
  const { accessToken } = useAuth();
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const [label, setLabel] = useState<ShippingLabel | null>(null);

  // one idempotency key per quote, kept across retries so a double click or retry can't buy twice
  const keys = useRef(new Map<string, string>());

  const ratesQuery = useAsync(getShippingRates, {
    auto: [{ itemId: item.item_id }, accessToken!],
  });
  const purchase = useAsync(purchaseShippingLabel);

  const search = ratesQuery.data;

  const rates = useMemo(
    () =>
      (search?.results ?? [])
        .flatMap((r) => r.rates)
        .sort((a, b) => a.pricePaise - b.pricePaise),
    [search],
  );
  const failedCarriers = (search?.results ?? []).filter((r) => r.status !== 'SUCCESS');

  const handleBuy = async (rate: CarrierRate) => {
        if (buyingId) return;
        
        let key = keys.current.get(rate.quoteId);
        
        if (!key) {
            key = crypto.randomUUID();
            keys.current.set(rate.quoteId, key);
        }
        
        setBuyingId(rate.quoteId);
        
        const result = await purchase.run({ quoteId: rate.quoteId, idempotencyKey: key }, accessToken!);
        
        setBuyingId(null);
        
        if (result) {
            setLabel(result);
            onPurchased(result.itemId, result.status);
        }
  };

  // success view
  if (label) {
    return (
      <Modal title="Label purchased" onClose={onClose}>
        <div className={styles.success} role="status">
          <p><strong>{label.carrierName}</strong> · {label.service}</p>
          <p>Tracking number: <strong>{label.trackingNumber}</strong></p>
          <p>{formatPrice(label.pricePaise, label.currency)}</p>
          {label.labelUrl && (
            <a href={label.labelUrl} target="_blank" rel="noopener noreferrer">Open label</a>
          )}
        </div>
        <div className={styles.actions}>
          <Button onClick={onClose}>Done</Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`Shipping rates · ${item.name}`} onClose={onClose}>
      <AsyncState
        what="shipping rates"
        loading={ratesQuery.loading && !search}
        error={ratesQuery.error}
        onRetry={ratesQuery.refetch}
      >
        {rates.length === 0 ? (
          <p className={styles.empty}>No carrier returned a rate for this item.</p>
        ) : (
          <ul className={styles.list}>
            {rates.map((rate, index) => (
              <li key={rate.quoteId} className={styles.rate}>
                <div className={styles.info}>
                  <span className={styles.carrier}>
                    {rate.carrierName}
                    {index === 0 && <span className={styles.badge}>Cheapest</span>}
                  </span>
                  <span className={styles.meta}>
                    {rate.serviceName ?? rate.service} · {formatDays(rate.minDays, rate.maxDays)}
                  </span>
                </div>
                <span className={styles.price}>{formatPrice(rate.pricePaise, rate.currency)}</span>
                <Button
                  size="sm"
                  variant="outline"
                  loading={buyingId === rate.quoteId}
                  loadingText="Buying…"
                  disabled={buyingId !== null && buyingId !== rate.quoteId}
                  onClick={() => handleBuy(rate)}
                  aria-label={`Buy ${rate.carrierName} ${rate.serviceName ?? rate.service} label`}
                >
                  Buy label
                </Button>
              </li>
            ))}
          </ul>
        )}

        {failedCarriers.length > 0 && (
          <p className={styles.note}>
            {failedCarriers.map((r) => r.carrier).join(', ')} couldn’t be reached, so their rates aren’t shown.
          </p>
        )}

        {purchase.error && (
          <p className={styles.error} role="alert">
            Couldn’t buy the label: {purchase.error.message}
          </p>
        )}

        <div className={styles.actions}>
          <Button variant="outline" onClick={onClose} disabled={buyingId !== null}>Close</Button>
        </div>
      </AsyncState>
    </Modal>
  );
}