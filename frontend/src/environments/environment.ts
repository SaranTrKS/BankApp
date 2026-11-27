// Used for local development (`ng serve`). The production build swaps this file
// for environment.prod.ts via the "fileReplacements" entry in angular.json.
export const environment = {
  production: false,
  apiBase: 'http://127.0.0.1:8000',
  // Firebase web config for phone (SMS) sign-in — public by design (it ships to every browser).
  // Project "dccb-vzm-bank"; see docs/auth-and-manager.md.
  firebase: {
    apiKey: 'AIzaSyBW-DmXEWeXN--zJiHC6NhcaWXH6ThsPVg',
    authDomain: 'dccb-vzm-bank.firebaseapp.com',
    projectId: 'dccb-vzm-bank',
    storageBucket: 'dccb-vzm-bank.firebasestorage.app',
    messagingSenderId: '545606910145',
    appId: '1:545606910145:web:d684c9bfdeafa8264d9440',
  },
};
