// Lets phones install Vajra BuildFlow to the home screen. It stores nothing
// offline: every page and all attendance/leave data always come live from the server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
