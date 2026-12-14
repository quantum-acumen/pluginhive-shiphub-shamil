import { AsyncState } from "@/components/ui/AsyncState";
import { StatusSummary } from "@/components/ui/StatusSummary/StatusSummary ";
import { useAsync } from "@/hooks/useAsync";
import { useAuth } from "@/hooks/useAuth";
import styles from './SellerDashboard.module.css';
import { fetchSellerItemsSummary } from "@/api/sellerOrderItems";

export function SellerDashboard() {

    const { accessToken } = useAuth();
    
    const summaryQuery = useAsync(fetchSellerItemsSummary, {
        auto: [ {},accessToken!],
    });
    
    const summary = summaryQuery.data?.sellerItemSummary ?? null;
    return (
        <div className={styles.page}>
            <AsyncState
                what="seller_summary"
                loading={summaryQuery.loading && !summary}
                error={summaryQuery.error}
                onRetry={summaryQuery.refetch}
            >
                <div className={styles.summaryHead}>
                    <StatusSummary
                        totalLabel="TOTAL ITEMS"
                        totalOrders={summary?.totalItems ?? 0}
                        itemCounts={summary?.byStatus ?? []}
                    />
                </div>
            </AsyncState>
        </div>
    );
}