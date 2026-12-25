import { environment } from '../../environments/environment';
import { normalizeAssetUrls, normalizeToHttps } from './url-normalizer.util';

describe('canonical asset URL normalization', () => {
  const original = { ...environment };

  afterEach(() => Object.assign(environment, original));

  it('resolves backend-relative uploads against the configured backend exactly once', () => {
    Object.assign(environment, { production: true, apiUrl: 'http://localhost:5000/api', backendUrl: 'http://localhost:5000' });
    expect(normalizeToHttps('/uploads/submissions/page-1.jpg'))
      .toBe('http://localhost:5000/uploads/submissions/page-1.jpg');
    expect(normalizeToHttps('http://localhost:5000/uploads/submissions/page-1.jpg'))
      .toBe('http://localhost:5000/uploads/submissions/page-1.jpg');
  });

  it('repairs legacy localhost and private-network upload URLs in production', () => {
    Object.assign(environment, { production: true, apiUrl: 'http://localhost:5000/api', backendUrl: 'http://localhost:5000' });
    expect(normalizeToHttps('http://localhost:5000/uploads/submissions/page-1.jpg'))
      .toBe('http://localhost:5000/uploads/submissions/page-1.jpg');
    expect(normalizeToHttps('http://192.168.1.8:5000/uploads/submissions/page-2.jpg'))
      .toBe('http://localhost:5000/uploads/submissions/page-2.jpg');
  });

  it('preserves local development and external safe asset URLs', () => {
    Object.assign(environment, { production: false, apiUrl: 'http://localhost:5000/api', backendUrl: 'http://localhost:5000' });
    expect(normalizeToHttps('/uploads/submissions/page-1.jpg'))
      .toBe('http://localhost:5000/uploads/submissions/page-1.jpg');
    expect(normalizeToHttps('http://localhost:5000/uploads/submissions/page-1.jpg'))
      .toBe('http://localhost:5000/uploads/submissions/page-1.jpg');
    expect(normalizeToHttps('https://images.unsplash.com/photo-1')).toBe('https://images.unsplash.com/photo-1');
    expect(normalizeToHttps('blob:http://localhost:4200/id')).toBe('blob:http://localhost:4200/id');
    expect(normalizeToHttps('data:image/png;base64,abc')).toBe('data:image/png;base64,abc');
  });

  describe('both live domains share one backend', () => {
    const onRubrilo = { production: true, apiUrl: 'https://rubrilo.com/api', backendUrl: 'https://rubrilo.com' };
    const onOldDomain = { production: true, apiUrl: 'https://comarkerback.roznahub.com/api', backendUrl: 'https://comarkerback.roznahub.com' };

    it('sends old-backend URLs (http or https, any case) through the domain in use, keeping path, query and hash', () => {
      Object.assign(environment, onRubrilo);
      expect(normalizeToHttps('https://comarkerback.roznahub.com/files/submissions/page%201.jpg?v=2#p'))
        .toBe('https://rubrilo.com/files/submissions/page%201.jpg?v=2#p');
      expect(normalizeToHttps('http://comarkerback.roznahub.com/uploads/avatars/a.png'))
        .toBe('https://rubrilo.com/uploads/avatars/a.png');
      expect(normalizeToHttps('HTTPS://ComarkerBack.RoznaHub.com/files/feedback/f.pdf'))
        .toBe('https://rubrilo.com/files/feedback/f.pdf');
      expect(normalizeToHttps('https://comarkerback.roznahub.com')).toBe('https://rubrilo.com');
    });

    it('sends rubrilo.com file URLs through the old backend when the app runs on the old domain', () => {
      Object.assign(environment, onOldDomain);
      expect(normalizeToHttps('https://rubrilo.com/files/submissions/page-1.jpg?x=1'))
        .toBe('https://comarkerback.roznahub.com/files/submissions/page-1.jpg?x=1');
      expect(normalizeToHttps('https://rubrilo.com/uploads/class-banners/b.png'))
        .toBe('https://comarkerback.roznahub.com/uploads/class-banners/b.png');
      expect(normalizeToHttps('http://comarkerback.roznahub.com/files/submissions/page-2.jpg'))
        .toBe('https://comarkerback.roznahub.com/files/submissions/page-2.jpg');
    });

    it('leaves each domain\'s own URLs unchanged', () => {
      Object.assign(environment, onRubrilo);
      expect(normalizeToHttps('https://rubrilo.com/files/submissions/page-1.jpg')).toBe('https://rubrilo.com/files/submissions/page-1.jpg');
      Object.assign(environment, onOldDomain);
      expect(normalizeToHttps('https://comarkerback.roznahub.com/files/submissions/page-1.jpg'))
        .toBe('https://comarkerback.roznahub.com/files/submissions/page-1.jpg');
    });

    it('does not rewrite app pages, look-alike hosts or external URLs', () => {
      Object.assign(environment, onOldDomain);
      for (const url of [
        'https://rubrilo.com/teacher/classes',
        'https://rubrilo.com/filesystem/x.png',
        'https://rubrilo.com/uploadsx/a.png',
        'http://rubrilo.com/files/submissions/page-1.jpg',
        'https://rubrilo.com.evil.example/files/a.png',
        'https://www.rubrilo.com/files/a.png',
        'https://comarkers.roznahub.com/uploads/a.png',
        'https://images.unsplash.com/photo-1'
      ]) expect(normalizeToHttps(url)).withContext(url).toBe(url);
      Object.assign(environment, onRubrilo);
      for (const url of [
        'https://comarkerback.roznahub.com.evil.example/files/a.png',
        'https://evil.example/?u=https://comarkerback.roznahub.com/files/a.png'
      ]) expect(normalizeToHttps(url)).withContext(url).toBe(url);
    });
  });

  it('normalizes the shared main-image and thumbnail array without double-prefixing', () => {
    Object.assign(environment, { production: true, apiUrl: 'http://localhost:5000/api', backendUrl: 'http://localhost:5000' });
    expect(normalizeAssetUrls([
      'http://127.0.0.1:5000/uploads/submissions/page-1.jpg',
      '/uploads/submissions/page-2.jpg',
      'http://localhost:5000/uploads/submissions/page-3.jpg'
    ])).toEqual([
      'http://localhost:5000/uploads/submissions/page-1.jpg',
      'http://localhost:5000/uploads/submissions/page-2.jpg',
      'http://localhost:5000/uploads/submissions/page-3.jpg'
    ]);
  });
});
