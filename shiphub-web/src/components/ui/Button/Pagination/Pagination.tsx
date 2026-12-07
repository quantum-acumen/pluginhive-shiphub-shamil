import { useEffect, useState } from "react";
import type { Pagination } from "@/api/shared";
import { useDebouncedCallback } from "../../../../hooks/useDebouncedCallback";

const MAX_LIMIT = 100;
type PaginationProps = Readonly<{
    count: number;
    pagination: Pagination;
    loading: boolean;
    handlePageChange: (page:number)=> void;
    handleLimitChange: (limit:number)=> void
}>


export function Pagination({
    count,
    pagination,
    loading,
    handleLimitChange, 
    handlePageChange}:PaginationProps) 
{
    const [page, setPage] = useState<number>(1)
    const [limit, setLimit] = useState<number>(20)


    const { debounced: debouncedPageChange, cancel: cancelPageChange } = useDebouncedCallback(handlePageChange, 500);
    const { debounced: debouncedLimitChange, cancel: cancelLimitChange } = useDebouncedCallback(handleLimitChange, 1000);

    const handleLimitChangeEvent = (e: React.ChangeEvent<HTMLInputElement>) => {
        const limitValue = Number(e.target.value);

        if (
            !Number.isInteger(limitValue) ||
            limitValue > MAX_LIMIT ||
            limitValue < 1
        ) {
            return;
        }

        setLimit(limitValue);
        debouncedLimitChange(limitValue);
    };

    const handlePageChangeEvent = (incr: number) => {

        const nextPage = Math.max(
            1,
            Math.min(pagination.totalPages || 1, page + incr)
        );

        setPage(nextPage);
        debouncedPageChange(nextPage);
    };

     // Synchronize local state with server pagination
    useEffect(() => {
        setPage(pagination.page);
    }, [pagination.page]);

    useEffect(() => {
        setLimit(pagination.limit);
    }, [pagination.limit]);

    // Cancel pending callbacks on unmount
    useEffect(() => {
        return () => {
            cancelPageChange();
            cancelLimitChange();
        };
    }, [cancelPageChange, cancelLimitChange]);

    return (
        <div className='pagination'>
            {!loading && <>
            <div className="page">
                <button 
                    aria-disabled={pagination.page <= 1}
                    className='page-action-icon'
                    onClick={()=>handlePageChangeEvent(-1)}
                >
                    &lt;
                </button>
                <span>{`page ${pagination.page}`}</span>
                <button 
                    aria-disabled={pagination.page >= pagination.totalPages}
                    className='page-action-icon'
                    onClick={()=>handlePageChangeEvent(1)}
                >
                    &gt;
                </button>
            </div>
            <div className='item-counts'>
                <p>{`showing ${count}/${pagination.total}, total pages: ${pagination.totalPages}`}</p>
                <span className='limit'>
                    <label htmlFor="limit">limit</label>
                    <input type='number' 
                        max={40} 
                        min={1} 
                        step={1} 
                        onChange={handleLimitChangeEvent}
                        value={limit}
                    />
                </span>
            </div>
            </>
            }
        </div>
    )
}