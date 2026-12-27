import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { FreeTrialApi, type KeptTrial, type KeptTrialResult, type TrialResult } from '../free-trial-api';
import { KeptTrialPage } from './kept-trial-page';
import { KeptTrialCard } from './kept-trial-card';

// Invented text, not a student's.
const result = (text: string): TrialResult => ({ text, corrections: [], correctionsAvailable: true, words: { total: 40, shown: 3, locked: 37, label: '+37 more words not marked in the free try' },
  photo: { status: 'unavailable', pages: [{ page: 1, width: 400, height: 500, locked: false }], words: [] } });
const ID_A = 'a'.repeat(24), ID_B = 'b'.repeat(24);

function fakeApi(list: KeptTrial[]) {
  const store = [...list];
  return {
    kept: jasmine.createSpy('kept').and.callFake(() => Promise.resolve([...store])),
    keptResult: jasmine.createSpy('keptResult').and.callFake((id: string) => Promise.resolve({ ...store.find(item => item.id === id)!, result: result(`Marker${id.slice(0, 1).toUpperCase()}word`) } as KeptTrialResult)),
    keptPhoto: jasmine.createSpy('keptPhoto').and.returnValue(new Promise<Blob>(() => undefined)),
    deleteKept: jasmine.createSpy('deleteKept').and.callFake((id: string) => { store.splice(store.findIndex(item => item.id === id), 1); return Promise.resolve({ deleted: true }); }),
    photo: jasmine.createSpy('photo'),
    fullCheck: jasmine.createSpy('fullCheck').and.resolveTo({ state: 'used', automatic: false, available: true, canRetry: false }),
  };
}

describe('KeptTrialPage ("Your free try")', () => {
  let fixture: ComponentFixture<KeptTrialPage>, api: ReturnType<typeof fakeApi>;
  const root = () => fixture.nativeElement as HTMLElement;
  const find = (selector: string) => root().querySelector<HTMLElement>(selector);
  const settle = async () => { for (let i = 0; i < 6; i += 1) { await fixture.whenStable(); fixture.detectChanges(); await new Promise(r => setTimeout(r, 0)); } };

  async function open(list: KeptTrial[], role = 'student'): Promise<void> {
    api = fakeApi(list);
    TestBed.configureTestingModule({ imports: [KeptTrialPage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: FreeTrialApi, useValue: api }, { provide: ActivatedRoute, useValue: { snapshot: { data: { role } } } }] });
    fixture = TestBed.createComponent(KeptTrialPage);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await settle();
  }
  afterEach(() => fixture?.destroy());

  it('shows the kept result, as on /try but kept: same text, no account offer, photo from the kept try', async () => {
    await open([{ id: ID_A, submittedAt: '2026-12-20T10:00:00.000Z' }]);
    expect(find('h1')!.textContent!.trim()).toBe('Your free try');
    expect(api.keptResult).toHaveBeenCalledOnceWith(ID_A);
    expect(find('[data-kept-intro]')!.textContent).toContain('This one shows the first part of your writing only.');
    expect(find('[data-kept-intro]')!.textContent).toContain('Sent on 20 December 2026.');
    expect(root().querySelector('a[href="/register"]')).toBeNull();
    expect(find('[data-kept-choice]')).toBeNull();
    expect(api.keptPhoto).toHaveBeenCalledWith(ID_A, 1);
    expect(api.photo).not.toHaveBeenCalled();
  });

  it('with tries kept from two browsers: the newest first, and each can be opened', async () => {
    await open([{ id: ID_B, submittedAt: null }, { id: ID_A, submittedAt: null }]);
    const choices = [...root().querySelectorAll<HTMLButtonElement>('[data-kept-choice]')];
    expect(choices.map(choice => choice.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(api.keptPhoto.calls.allArgs()).toEqual([[ID_B, 1]]);
    choices[1].click();
    await settle();
    expect(api.keptResult.calls.allArgs()).toEqual([[ID_B], [ID_A]]);
    expect(api.keptPhoto.calls.mostRecent().args).toEqual([ID_A, 1]);
    expect([...root().querySelectorAll('[data-kept-choice]')].map(choice => choice.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  });

  it('without a kept try says so and links back to My Classes', async () => {
    await open([], 'teacher');
    expect(find('[data-kept-none]')!.textContent).toContain('There is no free try in your account.');
    expect(find('[data-kept-none] a')!.getAttribute('href')).toBe('/teacher/my-classes');
  });

  it('a failed load says so with Try again', async () => {
    api = fakeApi([]);
    api.kept.and.returnValue(Promise.reject(new Error('offline')));
    TestBed.configureTestingModule({ imports: [KeptTrialPage], providers: [provideRouter([]), { provide: FreeTrialApi, useValue: api },
      { provide: ActivatedRoute, useValue: { snapshot: { data: { role: 'student' } } } }] });
    fixture = TestBed.createComponent(KeptTrialPage);
    fixture.detectChanges();
    await settle();
    expect(find('[data-kept-failed] [role="alert"]')!.textContent).toContain('We could not load your free try.');
  });

  it('delete asks first (Cancel keeps it, focus back on Delete), then deletes for good and says so', async () => {
    await open([{ id: ID_A, submittedAt: null }]);
    find('[data-kept-delete]')!.click();
    await settle();
    const dialog = find('[data-kept-confirm]') as HTMLDialogElement;
    expect(dialog.open).toBeTrue();
    expect(dialog.textContent).toContain('The essay, its picture, its results and your practice are deleted for good.');
    expect(document.activeElement).toBe(find('[data-kept-cancel]'));
    find('[data-kept-cancel]')!.click();
    await settle();
    expect(find('[data-kept-confirm]')).toBeNull();
    expect(api.deleteKept).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(find('[data-kept-delete]'));

    find('[data-kept-delete]')!.click();
    await settle();
    find('[data-kept-confirm-delete]')!.click();
    await settle();
    expect(api.deleteKept).toHaveBeenCalledOnceWith(ID_A);
    expect(find('[data-kept-notice]')!.textContent!.trim()).toBe('Your free try was deleted.');
    expect(find('[data-kept-none]')).not.toBeNull();
  });

  it('a refused delete keeps the dialog open with the reason', async () => {
    await open([{ id: ID_A, submittedAt: null }]);
    api.deleteKept.and.returnValue(Promise.reject(new Error('offline')));
    find('[data-kept-delete]')!.click();
    await settle();
    find('[data-kept-confirm-delete]')!.click();
    await settle();
    expect(find('[data-kept-delete-error]')!.textContent).toContain('We could not delete your free try.');
    expect((find('[data-kept-confirm]') as HTMLDialogElement).open).toBeTrue();
    (find('[data-kept-confirm]') as HTMLDialogElement).close();
  });
});

describe('KeptTrialCard (My Classes)', () => {
  async function card(list: KeptTrial[] | Error): Promise<HTMLElement> {
    const api = { kept: () => (list instanceof Error ? Promise.reject(list) : Promise.resolve(list)) };
    TestBed.configureTestingModule({ imports: [KeptTrialCard], providers: [provideRouter([]), { provide: FreeTrialApi, useValue: api }] });
    const fixture = TestBed.createComponent(KeptTrialCard);
    fixture.componentRef.setInput('role', 'student');
    fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('links to "Your free try" when the account kept one', async () => {
    const root = await card([{ id: ID_A, submittedAt: null }]);
    expect(root.querySelector('[data-kept-trial-card]')!.textContent).toContain('You kept your free try in your account.');
    expect(root.querySelector('[data-kept-trial-link]')!.getAttribute('href')).toBe('/student/free-try');
  });

  it('shows nothing without a kept try, or when the call fails', async () => {
    expect((await card([])).querySelector('[data-kept-trial-card]')).toBeNull();
    TestBed.resetTestingModule();
    expect((await card(new Error('offline'))).querySelector('[data-kept-trial-card]')).toBeNull();
  });
});
