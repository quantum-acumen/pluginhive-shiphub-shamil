import { useState, type FormEvent } from 'react';
import type { CatalogItem } from '@/types/catalog.types';
import type { OrderSummary, Priority } from '@/types/order.types';
import { createOrder } from '../../../api/orders';
import { fieldErrorsFrom } from '../../../http/graphql-client';
import { useAsync } from '../../../hooks/useAsync';
import { Modal } from '../Modal/Modal';
import { TextField } from '../../ui/Field/TextField';
import { SelectField, type Option } from '../../ui/Field/SelectField';
import { ItemPicker } from './ItemPicker';
import styles from './AddNewOrder.module.css';
import { Button } from '../../ui/Button/Button';
import { useAuth } from '@/hooks/useAuth';
import { TextAreaField } from '@/components/ui/Field/TextAreaField';

const MAX_CUSTOMER_LENGTH = 100;
const MAX_ITEMS = 50;

const PRIORITY_OPTIONS: Option<Priority>[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'low', label: 'Low' },
];

type Field = 'customer' | 'priority' | 'items' | 'note';
type FieldErrors = Partial<Record<Field, string>>;
const FIELDS: Field[] = ['customer', 'priority', 'items', 'note'];

interface Props {
    onClose: () => void;
    onCreated: (order: OrderSummary) => void;
}

/** Same rules the server enforces, so most mistakes are caught before a request is sent. */
function validate(customer: string, items: CatalogItem[]): FieldErrors {
    const errors: FieldErrors = {};
    const name = customer.trim();

    if (!name) errors.customer = 'Customer name is required';
    else if (name.length > MAX_CUSTOMER_LENGTH) {
        errors.customer = `Customer name must be at most ${MAX_CUSTOMER_LENGTH} characters`;
    }

    if (items.length === 0) errors.items = 'Select at least one item';
    else if (items.length > MAX_ITEMS) errors.items = `An order can have at most ${MAX_ITEMS} items`;

    return errors;
}

export function AddNewOrder({ onClose, onCreated }: Readonly<Props>) {
    const [customer, setCustomer] = useState('');
    const [priority, setPriority] = useState<Priority>('normal');
    const [items, setItems] = useState<CatalogItem[]>([]);
    const [note, setNote] = useState('');

    const [errors, setErrors] = useState<FieldErrors>({});          // from our own validation
    const [clearedServerFields, setClearedServerFields] = useState<Set<Field>>(
        () => new Set()
    );

    // One key per distinct submission: retrying the same data (double click, network retry) is safe,
    // and the key changes as soon as the user edits something, so changed data is never rejected.
    const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

    const { accessToken } = useAuth()

    const create = useAsync(createOrder);

    const fields = fieldErrorsFrom(create.error);

    const serverErrors: FieldErrors = Object.fromEntries(
        FIELDS.filter(
                (field) => fields[field] && !clearedServerFields.has(field)
            )
            .map((field) => [field, fields[field]])
    ) as FieldErrors;
    
    // Errors not tied to a field (e.g. network failure, idempotency conflict)
    const formError = create.error && Object.keys(serverErrors).length === 0 ? create.error.message : null;

    /** Updates a field and clears its error + rotates the idempotency key */
    const edit = <T,>(field: Field, setter: (value: T) => void) => (value: T) => {
        setter(value);
        setIdempotencyKey(crypto.randomUUID());
        setErrors((prev) => ({ ...prev, [field]: undefined }));
        // Hide the server validation error for this edited field
        setClearedServerFields((prev) => {
            const next = new Set(prev);
            next.add(field);
            return next;
        });
    };

    const handlePriority = edit<Priority>('priority', setPriority);

    const errorFor = (field: Field) => errors[field] ?? serverErrors[field];

    
    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();

        const found = validate(customer, items);
        setErrors(found);

        if (Object.keys(found).length > 0) return;

        // Allow server errors to appear again for this submission
        setClearedServerFields(new Set());

        const order = await create.run({
            customer: customer.trim(),
            priority,
            items: items.map((item) => ({
                item_id: item.item_id,
            })),
            idempotencyKey,
            note: note.trim() || undefined,
        }, accessToken!);

        if (order) onCreated(order);
    };


    return (
        <Modal title="Add new order" onClose={onClose}>
        <form className={styles.form} onSubmit={handleSubmit} noValidate>
            <div className={styles.inlineFields}>
                <TextField
                    label="Customer"
                    autoFocus
                    placeholder="Customer name"
                    value={customer}
                    error={errorFor('customer')}
                    onChange={edit('customer', setCustomer)}
                />

                <SelectField<Priority>
                    label="Priority"
                    value={priority}
                    options={PRIORITY_OPTIONS}
                    error={errorFor('priority')}
                    onChange={(value) => handlePriority(value || 'normal')}
                />
            </div>

            <div className={styles.columnFields}>
                <ItemPicker selected={items} error={errorFor('items')} onChange={edit('items', setItems)} />

                <TextAreaField
                    label="Note"
                    placeholder="Add delivery instructions or remarks (optional)"
                    value={note}
                    rows={3}
                    maxLength={200}
                    error={errorFor('note')}
                    onChange={edit('note', setNote)}
                    hint='Optional. Up to 200 characters'
                />
                {formError && <p className={styles.formError} role="alert">{formError}</p>}

                <div className={styles.actions}>
                    <Button variant="outline" onClick={onClose} disabled={create.loading}>Cancel</Button>
                    <Button type="submit" loading={create.loading} loadingText="Creating…">Create order</Button>
                </div>
            </div>
        </form>
        </Modal>
    );
}