
import crypto from 'node:crypto';

function escapeXml(value = '') {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');
}

/**
 * Generate a simple fake shipping label.
 * No external SVG or barcode library required.
 */
export function generateShippingLabelSvg({
    carrierName = 'Mock Express',
    shipmentId,
    trackingNumber,
    sender,
    receiver,
    weight,
    service,
    createdAt = new Date(),
}) {
    if (!shipmentId || !trackingNumber) {
        throw new Error(
            'shipmentId and trackingNumber are required'
        );
    }

    const safe = escapeXml;

    // Deterministic decorative barcode based on tracking number.
    const hash = crypto
        .createHash('sha256')
        .update(trackingNumber)
        .digest();

    let barcode = '';
    let x = 40;

    for (const byte of hash) {
        for (let bit = 0; bit < 4; bit++) {
            const width = ((byte >> bit) & 1) + 1;

            barcode += `
                <rect
                    x="${x}"
                    y="330"
                    width="${width}"
                    height="65"
                    fill="#111827"
                />
            `;

            x += width + 2;
        }
    }

    const date = new Date(createdAt).toISOString().slice(0, 10);

    return `
<svg xmlns="http://www.w3.org/2000/svg"
     width="600"
     height="480"
     viewBox="0 0 600 480">

    <rect width="600" height="480" fill="#ffffff"/>

    <rect x="10" y="10" width="580" height="460"
          fill="none" stroke="#111827" stroke-width="2"/>

    <text x="30" y="50" font-size="28"
          font-weight="bold" fill="#111827">
        ${safe(carrierName)}
    </text>

    <text x="30" y="78" font-size="13" fill="#6b7280">
        SHIPPING LABEL
    </text>

    <line x1="20" y1="95" x2="580" y2="95"
          stroke="#9ca3af"/>

    <text x="30" y="125" font-size="12" fill="#6b7280">
        TRACKING NUMBER
    </text>

    <text x="30" y="158" font-size="25"
          font-weight="bold" fill="#111827">
        ${safe(trackingNumber)}
    </text>

    <text x="30" y="195" font-size="12" fill="#6b7280">
        FROM
    </text>

    <text x="30" y="220" font-size="16"
          font-weight="bold" fill="#111827">
        ${safe(sender?.name)}
    </text>

    <text x="30" y="242" font-size="13" fill="#374151">
        ${safe(sender?.address)}
    </text>

    <text x="30" y="280" font-size="12" fill="#6b7280">
        SHIP TO
    </text>

    <text x="30" y="305" font-size="18"
          font-weight="bold" fill="#111827">
        ${safe(receiver?.name)}
    </text>

    <text x="30" y="325" font-size="13" fill="#374151">
        ${safe(receiver?.address)}
    </text>

    ${barcode}

    <text x="30" y="425" font-size="12" fill="#374151">
        Shipment: ${safe(shipmentId)}
    </text>

    <text x="30" y="447" font-size="12" fill="#374151">
        ${safe(service)} | ${safe(weight)} kg | ${safe(date)}
    </text>
</svg>
    `.trim();
}
