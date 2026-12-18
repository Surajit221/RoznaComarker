import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { httpTestingProviders } from '../../../../testing/standalone-test-providers';
import { PageTutorialLauncher } from './page-tutorial';
import { PageTutorial, ROUTE_TUTORIALS, TUTORIALS, tutorialUrl } from './page-tutorials';

const one: PageTutorial = { title: 'Create a class', file: 'one.html.txt', sha256: 'a'.repeat(64), published: true };
const two: PageTutorial = { title: 'Edit corrections', file: 'two.html.txt', sha256: 'b'.repeat(64), published: true };
const PLAYER = '<!DOCTYPE html><html><body><button id="play">Play</button><audio id="vo"></audio></body></html>';
const APP_PAGE = '<!DOCTYPE html><html><body><app-root></app-root></body></html>';

describe('PageTutorialLauncher', () => {
  let fixture: ComponentFixture<PageTutorialLauncher>;
  let http: HttpTestingController;
  let extra: HTMLElement[] = [];

  const root = () => fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) => root().querySelector<T>(selector);
  const launcher = () => q<HTMLButtonElement>('[data-tutorial-button]')!;
  const dialog = () => q<HTMLDialogElement>('[data-tutorial-dialog]')!;
  const frame = () => q<HTMLIFrameElement>('[data-tutorial-frame]');
  const add = (html: string) => {
    const holder = document.createElement('div'); holder.innerHTML = html; document.body.append(holder); extra.push(holder); return holder.firstElementChild as HTMLElement;
  };

  function render(tutorials: PageTutorial[]) {
    TestBed.configureTestingModule({ imports: [PageTutorialLauncher], providers: [...httpTestingProviders] });
    fixture = TestBed.createComponent(PageTutorialLauncher);
    http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('tutorials', tutorials);
    document.body.append(root());
    fixture.detectChanges();
  }
  function openReady(tutorial = one) {
    launcher().focus(); launcher().click(); fixture.detectChanges();
    http.expectOne(tutorialUrl(tutorial)).flush(PLAYER); fixture.detectChanges();
  }
  const expectClosed = () => {
    fixture.detectChanges();
    expect(dialog().open).withContext('dialog closed').toBeFalse();
    expect(frame()).withContext('the iframe (and its audio) is gone').toBeNull();
    expect(document.activeElement).withContext('focus is back on the button').toBe(launcher());
    expect(document.documentElement.style.overflow).withContext('the page scrolls again').toBe('');
  };

  beforeEach(() => {
    document.documentElement.style.overflow = '';
    // Other specs leave SweetAlerts open; one would (rightly) hide the button here.
    document.querySelectorAll('.swal2-container').forEach(el => el.remove());
  });
  afterEach(() => { extra.forEach(el => el.remove()); extra = []; fixture?.destroy(); root()?.remove(); http?.verify(); });

  it('asks for nothing before the click, then shows the tutorial in a script-only sandbox', async () => {
    render([one]);
    http.expectNone(() => true);
    expect(launcher().getAttribute('aria-label')).toBe('Tutorial: Create a class');
    expect(frame()).toBeNull();

    launcher().click(); fixture.detectChanges();
    expect(dialog().open).toBeTrue();
    expect(q('[data-tutorial-status]')!.textContent).toContain('Loading');
    const request = http.expectOne('/tutorials/one.html.txt?v=aaaaaaaaaaaa');
    expect(request.request.headers.has('Authorization')).toBeFalse();
    request.flush(PLAYER); fixture.detectChanges();

    expect(frame()!.getAttribute('src')).toMatch(/^blob:/);
    expect(frame()!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame()!.title).toBe('Create a class');
    expect(q('#' + dialog().getAttribute('aria-labelledby'))!.textContent).toContain('Create a class');
    const shown = await (await fetch(frame()!.getAttribute('src')!)).text();
    expect(shown.startsWith(PLAYER)).withContext('the file itself, unchanged, then the key listener').toBeTrue();
  });

  it('X closes it, removes the iframe, frees the blob and returns focus', () => {
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    render([one]); openReady();
    const src = frame()!.getAttribute('src')!;
    q('[data-tutorial-close]')!.click();
    expectClosed();
    expect(revoke).toHaveBeenCalledWith(src);
  });

  it('a click on the backdrop closes it, a click inside does not', () => {
    render([one]); openReady();
    q('.page-tutorial__head')!.click(); fixture.detectChanges();
    expect(dialog().open).toBeTrue();
    dialog().click();
    expectClosed();
  });

  it('Escape in the dialog closes it and never reaches the page behind', () => {
    render([one]); openReady();
    const seen = jasmine.createSpy('page Escape handler');
    document.addEventListener('keydown', seen);
    q('[data-tutorial-close]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.removeEventListener('keydown', seen);
    expect(seen).not.toHaveBeenCalled();
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }));
    expectClosed();
  });

  it('Escape inside the player closes it, and only a message from the player\'s own window counts', () => {
    render([one]); openReady();
    const say = (source: MessageEventSource | null, data: unknown) => {
      window.dispatchEvent(new MessageEvent('message', { source, data })); fixture.detectChanges();
    };
    const other = add('<iframe title="other"></iframe>') as HTMLIFrameElement;
    say(window, 'rubrilo-tutorial:escape'); say(other.contentWindow, 'rubrilo-tutorial:escape'); say(null, 'rubrilo-tutorial:escape');
    say(frame()!.contentWindow, 'something else'); say(frame()!.contentWindow, { type: 'rubrilo-tutorial:escape' });
    expect(dialog().open).withContext('other windows and other messages are ignored').toBeTrue();
    say(frame()!.contentWindow, 'rubrilo-tutorial:escape');
    expectClosed();
  });

  it('the added listener reports only Escape, from the real sandboxed frame', async () => {
    render([one]); launcher().click(); fixture.detectChanges();
    const press = (key: string) => `dispatchEvent(new KeyboardEvent('keydown',{key:'${key}'}));`;
    const got: unknown[] = [];
    const done = new Promise<void>(resolve => window.addEventListener('message', function on(event) {
      if (event.source !== frame()?.contentWindow) return;
      got.push(event.data); if (event.data === 'end') { window.removeEventListener('message', on); resolve(); }
    }));
    const seen = spyOn(fixture.componentInstance as unknown as { close(): void }, 'close').and.stub();
    http.expectOne(tutorialUrl(one)).flush(`${PLAYER}<script>onload=()=>{${press('a')}${press('Enter')}${press('Escape')}parent.postMessage('end','*')}</script>`);
    fixture.detectChanges();
    await done;
    expect(got).toEqual(['rubrilo-tutorial:escape', 'end']);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('Tab stays inside: both edges lead back into the dialog', () => {
    render([one]); openReady();
    q('[data-tutorial-edge="end"]')!.focus();
    expect(document.activeElement).toBe(q('[data-tutorial-close]'));
    q('[data-tutorial-edge="start"]')!.focus();
    expect(document.activeElement).toBe(frame());
  });

  it('a missing file (an error, or the app page in its place) shows a message and Retry works', () => {
    render([one]); launcher().click(); fixture.detectChanges();
    http.expectOne(tutorialUrl(one)).flush('', { status: 404, statusText: 'Not Found' }); fixture.detectChanges();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
    q('[data-tutorial-retry]')!.click(); fixture.detectChanges();
    http.expectOne(tutorialUrl(one)).flush(APP_PAGE); fixture.detectChanges();
    expect(frame()).withContext('the app never opens inside itself').toBeNull();
    expect(q('[role="alert"]')).not.toBeNull();
    q('[data-tutorial-retry]')!.click(); fixture.detectChanges();
    http.expectOne(tutorialUrl(one)).flush(PLAYER); fixture.detectChanges();
    expect(frame()).not.toBeNull();
  });

  it('closing while it loads cancels the request', () => {
    render([one]); launcher().focus(); launcher().click(); fixture.detectChanges();
    const request = http.expectOne(tutorialUrl(one));
    q('[data-tutorial-close]')!.click();
    expect(request.cancelled).toBeTrue();
    expectClosed();
  });

  it('two tutorials open a menu first; Escape, an outside click and a choice close the menu', () => {
    render([one, two]);
    const items = () => [...root().querySelectorAll<HTMLButtonElement>('[data-tutorial-item]')];
    expect(launcher().getAttribute('aria-expanded')).toBe('false');
    launcher().click(); fixture.detectChanges();
    expect(launcher().getAttribute('aria-expanded')).toBe('true');
    expect(items().map(item => item.textContent!.trim())).toEqual(['Create a class', 'Edit corrections']);
    expect(dialog().open).toBeFalse();
    items()[0].focus();
    items()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); fixture.detectChanges();
    expect(items().length).toBe(0);
    expect(document.activeElement).toBe(launcher());
    launcher().click(); fixture.detectChanges();
    document.body.click(); fixture.detectChanges();
    expect(items().length).withContext('outside click').toBe(0);
    launcher().click(); fixture.detectChanges();
    items()[1].focus(); items()[1].click(); fixture.detectChanges(); // the focused item goes away with the menu: the browser cannot return to it
    expect(items().length).toBe(0);
    http.expectOne(tutorialUrl(two)).flush(PLAYER); fixture.detectChanges();
    expect(frame()!.title).toBe('Edit corrections');
    q('[data-tutorial-close]')!.click();
    expectClosed();
  });

  it('another page\'s tutorials close an open one', () => {
    render([one]); openReady();
    fixture.componentRef.setInput('tutorials', [two]); fixture.detectChanges();
    expect(frame()).toBeNull();
    expect(dialog().open).toBeFalse();
    expect(launcher().getAttribute('aria-label')).toBe('Tutorial: Edit corrections');
  });

  it('leaving the page while it is open frees everything', () => {
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    render([one]); openReady();
    expect(document.documentElement.style.overflow).toBe('hidden');
    fixture.destroy();
    expect(revoke).toHaveBeenCalled();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('hides the button while any other dialog or preview is open, and only then', () => {
    render([one]);
    const visible = () => launcher().getClientRects().length > 0;
    expect(visible()).toBeTrue();
    const closedDialog = add('<dialog aria-modal="true"></dialog>') as HTMLDialogElement;
    add('<div role="dialog" aria-modal="false"></div>');
    expect(visible()).withContext('closed dialogs and inline confirmations do not count').toBeTrue();
    closedDialog.show(); // as the student preview
    expect(visible()).withContext('open <dialog>').toBeFalse();
    closedDialog.close();
    for (const html of ['<section role="dialog" aria-modal="true"></section>', '<div class="fixed inset-0"></div>', '<div class="wv-teacher-overlay"></div>', '<div class="wer-backdrop"></div>']) {
      const el = add(html);
      expect(visible()).withContext(html).toBeFalse();
      el.remove();
      expect(visible()).withContext(`after ${html}`).toBeTrue();
    }
  });

  it('never prints', () => {
    render([one]);
    const rules = [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch { return []; } })
      .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.conditionText === 'print')
      .flatMap(rule => [...rule.cssRules]).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && q('.page-tutorial__launcher')!.matches(rule.selectorText));
    expect(rules.some(rule => rule.style.display === 'none' && rule.style.getPropertyPriority('display') === 'important')).toBeTrue();
  });
});

describe('tutorial files', () => {
  const sha = async (url: string) => {
    const bytes = await (await fetch(url)).arrayBuffer();
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  };
  /** The client's files as supplied (2026-12-16). A changed file needs its new hash here and in page-tutorials.ts. */
  const SUPPLIED: Record<string, string> = {
    'rubrilo-create-class-tutorial.html.txt': '1027f5c03e5256150f73f4c5a22459d7550e342809fae80cf07dd5b10c857954',
    'rubrilo-writing-assignment-tutorial.html.txt': '2650951f56543a1611eb141be718a8b73bbd128c42ebb763de2904e614622938',
    'rubrilo-review-writing-tutorial.html.txt': 'f3a49b472f62dd9f4bae6f4270464dc6cc008897a34eaf07383e824db4ee7a91',
    'rubrilo-edit-corrections-tutorial.html.txt': '41a81aa8687c19128d86e5e585aa40f8613916589930479f19bb819a971d74b7',
  };

  it('knows the four supplied files by their exact hash', () => {
    expect(Object.fromEntries(Object.values(TUTORIALS).map(t => [t.file, t.sha256]))).toEqual(SUPPLIED);
  });
  it('every published file is served byte for byte as supplied', async () => {
    const published = Object.values(TUTORIALS).filter(t => t.published);
    expect(published.length).toBeGreaterThan(1);
    for (const t of published) expect(await sha(tutorialUrl(t))).withContext(t.file).toBe(SUPPLIED[t.file]);
  });
  it('maps exactly the three pages', () => {
    expect(Object.fromEntries(Object.entries(ROUTE_TUTORIALS).map(([route, list]) => [route, list.map(t => t.file.replace(/^rubrilo-|-tutorial\.html\.txt$/g, ''))]))).toEqual({
      'teacher/my-classes': ['create-class'],
      'teacher/my-classes/detail/:slug': ['writing-assignment'],
      'teacher/my-classes/detail/student-submissions/:studentId': ['review-writing', 'edit-corrections'],
    });
  });
});
