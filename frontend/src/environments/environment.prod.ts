// Used for the production build (the one Vercel deploys). Replace apiBase with
// your actual Render backend URL once it's deployed — see docs/deployment.md.
export const environment = {
  production: true,
  apiBase: 'https://bankapp-backend-nboo.onrender.com',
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
