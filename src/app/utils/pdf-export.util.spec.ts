import { createOffscreenHost, destroyOffscreenHost, generatePdfFromElement } from './pdf-export.util';

// The PDF libraries are fetched when a PDF is made (scripts/qa-bundle.cjs checks that no page loads them earlier). The PDF itself is
// the same: real html2canvas and jsPDF, made-up text.
describe('generatePdfFromElement', () => {
  let host: HTMLDivElement;
  beforeEach(() => { host = createOffscreenHost(794); });
  afterEach(() => destroyOffscreenHost(host));
  const pages = async (blob: Blob) => ((await blob.text()).match(/\/Type \/Page\b(?!s)/g) || []).length;

  it('makes a one-page PDF', async () => {
    host.innerHTML = '<p style="height:200px">Made-up worksheet</p>';
    const pdf = await generatePdfFromElement(host, { scale: 1 });
    expect(pdf.type).toBe('application/pdf');
    expect((await pdf.text()).slice(0, 5)).toBe('%PDF-');
    expect(await pages(pdf)).toBe(1);
  });

  it('splits a long document over pages', async () => {
    host.innerHTML = '<p style="height:2500px">Made-up long worksheet</p>';
    expect(await pages(await generatePdfFromElement(host, { scale: 1 }))).toBe(3);
  });
});
