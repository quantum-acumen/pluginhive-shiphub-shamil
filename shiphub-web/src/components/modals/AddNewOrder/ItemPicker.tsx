import { useState } from 'react';
import type { CatalogItem } from '@/types/catalog.types';
import { fetchCatalogItems } from '../../../api/catlogItems';
import { useAsync } from '../../../hooks/useAsync';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { TextField } from '../../ui/Field/TextField';
import { AsyncState } from '../../ui/AsyncState';
import styles from './ItemPicker.module.css';
import { useAuth } from '@/hooks/useAuth';

interface Props {
  selected: CatalogItem[];
  onChange: (items: CatalogItem[]) => void;
  error?: string;
}

export function ItemPicker({ selected, onChange, error }: Readonly<Props>) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);

  const { accessToken } = useAuth();

  const catalog = useAsync(fetchCatalogItems, { auto: [{ searchQuery: debouncedSearch }, accessToken!!] });
  const results = catalog.data ?? [];

  const isSelected = (id: string) => selected.some((item) => item.item_id === id);

  const toggle = (item: CatalogItem) =>
    onChange(isSelected(item.item_id) ? selected.filter((s) => s.item_id !== item.item_id) : [...selected, item]);

  return (
    <fieldset className={styles.picker} aria-invalid={error ? true : undefined}>
      <legend className={styles.legend}>Items ({selected.length} selected)</legend>

      {selected.length > 0 && (
        <ul className={styles.chips}>
          {selected.map((item) => (
            <li key={item.item_id} className={styles.chip}>
              {item.name}
              <button
                type="button"
                className={styles.chipRemove}
                aria-label={`Remove ${item.name}`}
                onClick={() => toggle(item)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <TextField label="Search items" hideLabel placeholder="Search items" value={search} onChange={setSearch} />

      <div className={[styles.box, error && styles.invalid].filter(Boolean).join(' ')}>
        <AsyncState
          what="items"
          loading={catalog.loading && !catalog.data}
          error={catalog.error}
          onRetry={catalog.refetch}
        >
          {results.length === 0 ? (
            <p className={styles.empty}>No items found.</p>
          ) : (
            <ul className={styles.list}>
              {results.map((item) => (
                <li key={item.item_id}>
                  <label className={styles.option}>
                    <input
                      type="checkbox"
                      checked={isSelected(item.item_id)}
                      onChange={() => toggle(item)}
                    />
                    <span>{item.name}</span>
                    <span className={styles.type}>{item.type}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </AsyncState>
      </div>

      {error && <p className={styles.error} role="alert">{error}</p>}
    </fieldset>
  );
}