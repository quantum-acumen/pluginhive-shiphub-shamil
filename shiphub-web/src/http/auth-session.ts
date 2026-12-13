// Lets code outside React (the GraphQL client) ask AuthProvider for a new
// access token and tell it when the session is over.
type Handlers = {
    refresh: () => Promise<string>;
    onSessionExpired: () => void;
};

let handlers: Handlers | null = null;

export function setAuthHandlers(next: Handlers | null) {
    handlers = next;
}

export function getAuthHandlers() {
    return handlers;
}
