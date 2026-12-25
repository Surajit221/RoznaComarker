import { environment, productionOrigins } from './environment.prod';

describe('production URL configuration', () => {
  it('serves rubrilo.com from its own origin for both the app and the backend', () => {
    expect(productionOrigins('rubrilo.com'))
      .toEqual({ backendOrigin: 'https://rubrilo.com', frontendOrigin: 'https://rubrilo.com' });
  });

  it('keeps the original pair on the old domain and on any other host', () => {
    const original = { backendOrigin: 'https://comarkerback.roznahub.com', frontendOrigin: 'https://comarkers.roznahub.com' };
    for (const host of ['comarkers.roznahub.com', 'localhost', '192.168.0.100', '', 'www.rubrilo.com', 'rubrilo.com.evil.example', 'RUBRILO.COM.evil'])
      expect(productionOrigins(host)).withContext(host).toEqual(original);
  });

  it('uses the canonical HTTPS production origins (the test runner is not on rubrilo.com)', () => {
    expect(environment.apiUrl).toBe('https://comarkerback.roznahub.com/api');
    expect(environment.backendUrl).toBe('https://comarkerback.roznahub.com');
    expect(environment.API_URL).toBe('https://comarkerback.roznahub.com/api');
    expect(environment.apiBaseUrl).toBe('https://comarkerback.roznahub.com/api');
    expect(environment.UPLOADS_URL).toBe('https://comarkerback.roznahub.com/uploads');
    expect(environment.FRONTEND_URL).toBe('https://comarkers.roznahub.com');
  });

  it('appends the API prefix exactly once', () => {
    expect(`${environment.apiUrl}/assignments/my`).toBe(
      'https://comarkerback.roznahub.com/api/assignments/my'
    );
    expect(`${environment.API_URL}/assignments/my`).not.toContain('/api/api/');
  });

  it('does not contain a localhost production fallback', () => {
    expect(JSON.stringify(environment)).not.toContain('localhost');
  });
});
