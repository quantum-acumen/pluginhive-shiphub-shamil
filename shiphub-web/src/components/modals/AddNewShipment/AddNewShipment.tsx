import { useState } from "react";
import { createShipment } from "@/api/shipments";
import type { Shipment, CarrierCode } from "../../../types";
import { useAuth } from "@/hooks/useAuth";

type AddNewShipmentProps = {
    handleAddNewShipmentToggle:()=> void;
    hanldeCreateShipment: (newShipment: Shipment)=>void;
    orderId: string;
}
export function AddNewShipment({
    handleAddNewShipmentToggle, 
    hanldeCreateShipment,
    orderId}:   Readonly<AddNewShipmentProps>) 
{

    const [trackingNumber, setTrackingNumber] = useState<string>('');
    const [carrier, setCarrier] = useState<string>('');

    const idempotencyKey = crypto.randomUUID();
    const { accessToken } = useAuth();

    const handleAddNewShipment = () => {
            const trackingNumberLength = trackingNumber.trim().length
            if (!trackingNumberLength || trackingNumberLength === 0 || !carrier.trim()) {
                alert('Please fill in both carrier and tracking number fields.');
                return;
            }

            if (trackingNumberLength < 5 || trackingNumberLength > 40) {
                alert(`Invalid tracking number length(must be between 5-40), now ${trackingNumber.length}`);
                return;
            }
            
            // handling creation of new order without refreshing the whole page.
            const newShipment = createShipment({ itemId: orderId, trackingNumber, carrier: carrier as CarrierCode, idempotencyKey }, accessToken!);
            newShipment.then(shipment => {
                hanldeCreateShipment(shipment);
                setTrackingNumber('');
            }).catch(err => {
                console.error('Error creating shipment:', err);
                alert('Failed to create shipment. Please try again.');
            });
        }

    return (
        <div className="modal-overlay">
            <div className="modal">

                <h2 className="modal-title">Add New shipment</h2>

                <input
                    type="number"
                    className='input-field'
                    placeholder="Tracking number "
                    value={trackingNumber}
                    onChange={e => setTrackingNumber(e.target.value)}
                />

                <select 
                    name="carrier" 
                    id="" 
                    onChange={e => setCarrier(e.target.value)}
                >
                    <option value="">Select carrier</option>
                    <option value="FedEx">FedEx</option>
                    <option value="DHL">DHL</option>
                    <option value="UPS">UPS</option>
                </select>

                <div className="modal-actions">
                    <button  className='btn-primary' onClick={handleAddNewShipmentToggle}>
                        Cancel
                    </button>
                    <button  className='btn-primary' onClick={handleAddNewShipment}>
                        Add shipment
                    </button>
                </div>

            </div>
        </div>
    )
}