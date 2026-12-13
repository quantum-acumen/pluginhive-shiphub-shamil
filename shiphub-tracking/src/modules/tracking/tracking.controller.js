import { getTrackingHistory } from './tracking.service.js';

export async function getTrackingHistoryController(req, res, next) {
    try {
        const tracking = await getTrackingHistory(req.params.shipmentId);

        res.status(200).json({
            success: true,
            data: tracking,
        });
    } catch (error) {
        next(error);
    }
}
