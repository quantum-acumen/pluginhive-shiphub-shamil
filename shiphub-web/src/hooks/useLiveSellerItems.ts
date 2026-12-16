
import { useEffect, useMemo, useState } from 'react';
import { useSocket } from './useSocket';
import type { SellerItem, ItemStatus } from '@/types';

type ItemUpdatedEvent = {
  item_id: string;
  status: ItemStatus;
  trackingNumber?: string;
  shipmentId?: string;
  updatedAt?: string;
};

export function useLiveSellerItems(
  serverRows: SellerItem[],
  activeStatusFilter: ItemStatus | ''
): SellerItem[] {
  const { socket, isConnected } = useSocket();

    const [patches, setPatches] = useState<
        Record<string, Partial<SellerItem>>
    >({});

    useEffect(() => {
        if (!isConnected) return;

        const onItemUpdated = (incoming: ItemUpdatedEvent) => {
        if (!incoming?.item_id || !incoming?.status) return;

        const itemId = incoming.item_id;

        setPatches((prev) => ({
            ...prev,
            [itemId]: {
            ...prev[itemId],
            status: incoming.status,
            ...(incoming.trackingNumber !== undefined && {
                trackingNumber: incoming.trackingNumber,
            }),
            ...(incoming.updatedAt !== undefined && {
                updatedAt: incoming.updatedAt,
            }),
            ...(incoming.shipmentId !== undefined && {
                shipmentId: incoming.shipmentId,
            }),
            },
        }));
        };

        socket.on('seller:item:updated', onItemUpdated);

        socket.emit('seller:items:subscribe');

        return () => {
        socket.off('seller:item:updated', onItemUpdated);
        socket.emit('seller:items:unsubscribe');
        };
    }, [socket, isConnected]);

    return useMemo(
        () =>
        serverRows
            .map((row) => ({
            ...row,
            ...patches[row.item_id],
            }))
            // .filter(
            // (row) =>
            //     !activeStatusFilter ||
            //     row.status === activeStatusFilter
            // ),
            ,
        [serverRows, patches, activeStatusFilter]
    );
}
