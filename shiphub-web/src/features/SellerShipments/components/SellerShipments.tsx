import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { AsyncState } from '@/components/ui/AsyncState/AsyncState';
import { Pagination } from '@/components/ui/Button/Pagination';
import { ShipmentHistoryModal } from '@/components/modals/ShipmentHistory/ShipmentHistoryModal';
import { fetchSellerShipments } from '@/api/shipments';
import type { CarrierCode, Shipment, ShipmentStatus } from '@/types/shipment.types';
import { SellerShipmentsList } from './SellerShipmentsList';
import { SellerShipmentsToolbar } from './SellerShipmentsToolbar';
import styles from './SellerShipments.module.css';

export function SellerShipments() {
    const { accessToken } = useAuth();

    const [status, setStatus] = useState<ShipmentStatus | ''>('');
    const [carrier, setCarrier] = useState<CarrierCode | ''>('');
    const [search, setSearch] = useState('');
    const [customer, setCustomer] = useState('');
    const [product, setProduct] = useState('');
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(10);
    const [historyShipment, setHistoryShipment] = useState<Shipment | null>(null);

    const debouncedSearch = useDebouncedValue(search, 400);
    const debouncedCustomer = useDebouncedValue(customer, 400);
    const debouncedProduct = useDebouncedValue(product, 400);

    // back to page 1 when filters change (same pattern as SellerOrders, no extra request)
    const filterKey = `${status}|${carrier}|${debouncedSearch}|${debouncedCustomer}|${debouncedProduct}`;
    const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
    if (prevFilterKey !== filterKey) {
        setPrevFilterKey(filterKey);
        setPage(1);
    }

    const shipmentsQuery = useAsync(fetchSellerShipments, {
        auto: [
        {
            status,
            carrier,
            searchQuery: debouncedSearch,
            customer: debouncedCustomer,
            product: debouncedProduct,
            page,
            limit,
        },
        accessToken!,
        ],
    });

    const result = shipmentsQuery.data;
    const rows = result?.data ?? [];
    const hasFilters = Boolean(search || customer || product || status || carrier);

    const handleLimitChange = (next: number) => {
        setLimit(next);
        setPage(1);
    };

    return (
        <section className={styles.page}>
        <header className={styles.header}>
            <h1 className={styles.title}>Shipments</h1>

            <SellerShipmentsToolbar
                search={search}
                status={status}
                carrier={carrier}
                customer={customer}
                product={product}
                onSearchChange={setSearch}
                onCustomerChange={setCustomer}
                onProductChange={setProduct}
                onStatusChange={setStatus}
                onCarrierChange={setCarrier}
            />
        </header>

        <AsyncState
            what="shipments"
            loading={shipmentsQuery.loading && !result}
            error={shipmentsQuery.error}
            onRetry={shipmentsQuery.refetch}
        >
            <div
                className={shipmentsQuery.loading ? styles.refreshing : undefined}
                aria-busy={shipmentsQuery.loading}
            >
            <SellerShipmentsList
                rows={rows}
                hasFilters={hasFilters}
                onViewHistory={setHistoryShipment}
            />
            </div>

            {result && rows.length > 0 && (
            <Pagination
                pagination={result}
                count={rows.length}
                loading={shipmentsQuery.loading}
                handlePageChange={setPage}
                handleLimitChange={handleLimitChange}
            />
            )}

            {historyShipment && (
            <ShipmentHistoryModal
                item={{ item_id: historyShipment.itemId, shipment: historyShipment }}
                onClose={() => setHistoryShipment(null)}
            />
            )}
        </AsyncState>
        </section>
    );
}
