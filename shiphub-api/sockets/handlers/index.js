import { registerItemHandlers } from './item-handler.js';

export function registerSocketHandlers(io, socket) {
  registerItemHandlers(io, socket);
}
