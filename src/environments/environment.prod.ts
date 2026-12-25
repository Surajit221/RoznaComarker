/**
 * One production build serves both live domains, side by side on one backend.
 * rubrilo.com (primary) reaches the backend on its own origin (/api, /files, /uploads);
 * any other host keeps the original pair. www.rubrilo.com is redirected to rubrilo.com by the proxy.
 */
export function productionOrigins(hostname: string): { backendOrigin: string; frontendOrigin: string } {
  return hostname === 'rubrilo.com'
    ? { backendOrigin: 'https://rubrilo.com', frontendOrigin: 'https://rubrilo.com' }
    : { backendOrigin: 'https://comarkerback.roznahub.com', frontendOrigin: 'https://comarkers.roznahub.com' };
}

const { backendOrigin, frontendOrigin } = productionOrigins(typeof window === 'undefined' ? '' : window.location.hostname);

export const environment = {
  production: true,
  adaptivePracticeFixtureEnabled: false,

  apiUrl: `${backendOrigin}/api`,
  backendUrl: backendOrigin,
  API_URL: `${backendOrigin}/api`,
  UPLOADS_URL: `${backendOrigin}/uploads`,
  apiBaseUrl: `${backendOrigin}/api`,

  FRONTEND_URL: frontendOrigin,
  // Dormant legacy subscription checkout compatibility; Assessment Credit purchases use PayPal.
  stripePublishableKey: '',

  firebase: {
    apiKey: 'AIzaSyAFT9-mTYIg6YUX6W6-Yn4I_FM4eJVOcgM',
    authDomain: 'rozna-comaker.firebaseapp.com',
    projectId: 'rozna-comaker',
    storageBucket: 'rozna-comaker.appspot.com',
    messagingSenderId: '705201289510',
    appId: '1:705201289510:web:e41bae6f26f915e66da9e7',
  },
};
