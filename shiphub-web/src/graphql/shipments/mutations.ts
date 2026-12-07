import { SHIPMENT_FIELDS } from "./fragments.ts";

export const CREATE_SHIPMENT = /* GraphQL */ `
  mutation CreateShipment($input: CreateShipmentInput!) {
    createShipment(input: $input) { ...ShipmentFields }
  }
  ${SHIPMENT_FIELDS}
`;
