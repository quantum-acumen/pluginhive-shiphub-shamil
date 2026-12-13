import { io } from 'socket.io-client';

export const socket = io('/', {
    path: '/socket.io',
    autoConnect: false,
    withCredentials: true,
    transports: ['polling', 'websocket'],
});
