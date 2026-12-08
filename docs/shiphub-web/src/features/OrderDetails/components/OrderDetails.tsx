import { useState } from 'react';
import { useParams } from 'react-router-dom';
// import type { Shipment } from '@/types/shipment.types.js';
// import type { Pagination as PaginationType } from '../../http)/order-apis';
// import type { Pagination as PaginationType } from '../../../api/shared.ts';

// import { SHIPMENTS_BY_ORDER_QUERY } from '@/graphql/shipments/queries';
// import { AddNewShipment } from '../../../modals/AddNewShipment/index.ts';
import { AsyncState } from '@/components/ui/AsyncState/index';
import { OrderItems } from './OrderItems';
// import { ShipmentsSection } from '../../Shipment/components/index';
import styles from './OrderDetails.module.css';
import { useAuth } from '@/hooks/useAuth';
import { fetchOrderById } from '@/api/orders';
import { useAsync } from '@/hooks/useAsync';

// type ShipmentPage = PaginationType & { data: Shipment[] };

// const EMPTY_PAGINATION: PaginationType = { page: 1, limit: 20, total: 0, totalPages: 1 };
const DONE_STATUSES = new Set(['Shipped', 'Delivered', 'Cancelled']);

export function OrderDetails() {
  const { id } = useParams<{ id: string }>();

//   const [page, setPage] = useState(1);
//   const [limit, setLimit] = useState(20);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const { accessToken } = useAuth();

//   const orderQuery = useGraphQLQuery<{ order: Order | null }, { id: string }>(
//     ORDER_QUERY,
//     id ? { id } : null,
//   );

  const orderQuery = useAsync(fetchOrderById, {
      auto: [id!!, accessToken!!],
    });

//   const shipmentsQuery = useGraphQLQuery<
//     { shipmentsByOrder: ShipmentPage },
//     { orderId: string; page: number; limit: number }
//   >(SHIPMENTS_BY_ORDER_QUERY, id ? { orderId: id, page, limit } : null);

  const order = orderQuery.data ?? null;
//   const shipmentPage = shipmentsQuery.data?.shipmentsByOrder;

  // An item can go into a new shipment until it is shipped (or otherwise finished).
  const unshippedItems = (order?.items ?? []).filter((item) => !DONE_STATUSES.has(item.status));
  const canAddShipment = unshippedItems.length > 0;

//   const handleShipmentCreated = () => {
//     setIsModalOpen(false);
//     setPage(1); // new shipment appears on the first page
//     // item statuses changed too, so refresh both
//     orderQuery.refetch();
//     shipmentsQuery.refetch();
//   };

//   const handleLimitChange = (next: number) => {
//     setLimit(next);
//     setPage(1);
//   };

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
                {canAddShipment ? (
                  <button type="button" className={styles.primary} onClick={() => setIsModalOpen(true)}>
                    Add shipment
                  </button>
                ) : (
                  <p className={styles.allShipped}>All items are shipped</p>
                )}
              </div>
            </header>

            <OrderItems items={order.items} />

            {/* <ShipmentsSection
              shipments={shipmentPage?.data ?? []}
              pagination={
                shipmentPage
                  ? {
                      page: shipmentPage.page,
                      limit: shipmentPage.limit,
                      total: shipmentPage.total,
                      totalPages: shipmentPage.totalPages,
                    }
                  : EMPTY_PAGINATION
              }
              limit={limit}
              loading={shipmentsQuery.loading}
              initialLoading={shipmentsQuery.loading && !shipmentPage}
              error={shipmentsQuery.error}
              onRetry={shipmentsQuery.refetch}
              onPageChange={setPage}
              onLimitChange={handleLimitChange}
            /> */}
          </>
        )}
      </AsyncState>

      {isModalOpen && canAddShipment && (
        <></>
        // <AddNewShipment
        //   orderId={id}
        //   availableItems={unshippedItems}
        //   hanldeCreateShipment={handleShipmentCreated}
        //   handleAddNewShipmentToggle={() => setIsModalOpen(false)}
        // />
      )}
    </div>
  );
}