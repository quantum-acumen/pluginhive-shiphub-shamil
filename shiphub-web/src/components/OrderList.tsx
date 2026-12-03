import { UNCHANGEBLE_STATUSES, type Order } from '../types.ts';
import StatusBadge from './StatusBadge.tsx';


type OrderListProps = Readonly<{
    Orders: Order[];
    handleMarkAsShipped: (orderId: string) => void; 
    handleViewOrder: (orderId: string) => void; 
}>

export default function OrderList({Orders, handleMarkAsShipped, handleViewOrder}:OrderListProps){

    if(Orders.length === 0) { return  <p> No Orders found</p> }

    return (
        <table className='order-list'>
            <thead className='order-list-header'>
                <tr>
                    <th>Order ID</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th className='td-action'>Actions</th>
                </tr>
            </thead>    
            <tbody>
                {Orders.map((order) => {
                    return (
                        <tr key={order.id} className='order-item' data-id={order.id}>
                            <td> {order.id}</td>
                            <td> {order.customer}</td>
                            <td>
                                <span className="status-text"><StatusBadge status={order.status} /></span>
                                
                            </td>
                            <td className='td-action-items'>
                                <div className='actions'>
                                    <button
                                    type="button"
                                    className="shp-btn"
                                    onClick={() => handleViewOrder(order.id)}
                                    >
                                    View Order
                                    </button>

                                    {!UNCHANGEBLE_STATUSES.includes(order.status) && (
                                    <button
                                        type="button"
                                        className="shp-btn"
                                        onClick={() => handleMarkAsShipped(order.id)}
                                    >
                                        Mark as Shipped
                                    </button>
                                    )}
                                </div>
                            </td>
                        </tr>
                    )
                })}
            </tbody>
        </table>
    )

}