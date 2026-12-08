import type { Key, ReactNode } from 'react';
import styles from './DataTable.module.css';

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'center' | 'right';
  className?: string;       // extra class for the td/th of this column
};

type DataTableProps<T> = Readonly<{
  columns: Column<T>[];
  rows: T[];
  getRowKey: (row: T) => Key;
  caption?: string;          // accessible name for screen readers (visually hidden)
  emptyMessage?: ReactNode;
  minWidth?: number;
}>;

const ALIGN = {
  left: styles.alignLeft,
  center: styles.alignCenter,
  right: styles.alignRight,
} as const;

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  caption,
  emptyMessage = 'No data to show.',
  minWidth = 560,
}: DataTableProps<T>) {
  if (rows.length === 0) {
    return <p className={styles.empty}>{emptyMessage}</p>;
  }

  const cellClass = (col: Column<T>) =>
    [ALIGN[col.align ?? 'left'], col.className].filter(Boolean).join(' ');

  return (
    <div className={styles.scroll}>
      <table className={styles.table} style={{ minWidth }}>
        {caption && <caption className={styles.visuallyHidden}>{caption}</caption>}
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} scope="col" className={cellClass(col)}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowKey(row)}>
              {columns.map((col) => (
                <td key={col.key} className={cellClass(col)}>
                  {col.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}