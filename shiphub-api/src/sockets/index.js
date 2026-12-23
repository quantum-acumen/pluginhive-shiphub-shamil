import { registerItemHandlers } from '../modules/orders/index.js';

export function registerSocketHandlers(io, socket) {
  registerItemHandlers(io, socket);
}
