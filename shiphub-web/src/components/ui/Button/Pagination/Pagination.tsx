
import type { Pagination } from "@/api/shared";
import { useState } from "react";

const MAX_LIMIT = 40;

type PaginationProps = Readonly<{
    count: number;
    pagination: Pagination;
    loading: boolean;
    handlePageChange: (page: number) => void;
    handleLimitChange: (limit: number) => void;
}>;

export function Pagination({
    count,
    pagination,
    loading,
    handleLimitChange,
    handlePageChange,
}: PaginationProps) {
    const [draftLimit, setDraftLimit] = useState(
        String(pagination.limit)
    );

    const handleLimitChangeEvent = (
        e: React.ChangeEvent<HTMLInputElement>
    ) => {
        setDraftLimit(e.target.value);
    };

    const commitLimitChange = () => {
        const limitValue = Number(draftLimit);

        if (
            !Number.isInteger(limitValue) ||
            limitValue > MAX_LIMIT ||
            limitValue < 1
        ) {
            setDraftLimit(String(pagination.limit));
            return;
        }

        if (limitValue !== pagination.limit) {
            handleLimitChange(limitValue);
        }
    };

    const handlePageChangeEvent = (incr: number) => {
        const nextPage = Math.max(
            1,
            Math.min(
                pagination.totalPages || 1,
                pagination.page + incr
            )
        );

        if (nextPage !== pagination.page) {
            handlePageChange(nextPage);
        }
    };

    return (
        <div className="pagination">
            {!loading && (
                <>
                    <div className="page">
                        <button
                            aria-disabled={pagination.page <= 1}
                            className="page-action-icon"
                            onClick={() => handlePageChangeEvent(-1)}
                            disabled={pagination.page <= 1}
                        >
                            &lt;
                        </button>

                        <span>{`page ${pagination.page}`}</span>

                        <button
                            aria-disabled={
                                pagination.page >= pagination.totalPages
                            }
                            className="page-action-icon"
                            onClick={() => handlePageChangeEvent(1)}
                            disabled={
                                pagination.page >= pagination.totalPages
                            }
                        >
                            &gt;
                        </button>
                    </div>

                    <div className="item-counts">
                        <p>
                            {`showing ${count}/${pagination.total}, total pages: ${pagination.totalPages}`}
                        </p>

                        <span className="limit">
                            <label htmlFor="limit">limit</label>

                            <input
                                key={pagination.limit}
                                id="limit"
                                type="number"
                                max={MAX_LIMIT}
                                min={1}
                                step={1}
                                value={draftLimit}
                                onChange={handleLimitChangeEvent}
                                onBlur={commitLimitChange}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.currentTarget.blur();
                                    }
                                }}
                            />
                        </span>
                    </div>
                </>
            )}
        </div>
    );
}
