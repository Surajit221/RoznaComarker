import { TestBed } from '@angular/core/testing';
import { RubricLibraryStateService } from './rubric-library-state.service';
import { RubricApiService, type SavedRubric } from '../api/rubric-api.service';

// The library's "Use": the chosen rubric waits for the next assignment, for the teacher who chose it only. Made-up data.
describe('RubricLibraryStateService chosen rubric', () => {
  const rubric = { _id: 'r1', name: 'Argument' } as SavedRubric;
  let state: RubricLibraryStateService;
  let before: string | null;

  /** A made-up, unsigned sign-in token: only its user id is read here. */
  const signIn = (userId: string, tokenId: string) => localStorage.setItem('backend_jwt',
    ['{}', JSON.stringify({ sub: userId, jti: tokenId, exp: Math.floor(Date.now() / 1000) + 3600 }), 'x'].map(part => btoa(part)).join('.'));

  beforeEach(() => {
    before = localStorage.getItem('backend_jwt');
    TestBed.configureTestingModule({ providers: [{ provide: RubricApiService, useValue: {} }] });
    state = TestBed.inject(RubricLibraryStateService);
    signIn('teacher-1', 'a');
  });
  afterEach(() => { if (before === null) localStorage.removeItem('backend_jwt'); else localStorage.setItem('backend_jwt', before); });

  it('is there until it is used, and is used once', () => {
    expect(state.chosenForAssignment()).toBeNull();
    state.useForNextAssignment(rubric);
    expect(state.chosenForAssignment()).toBe(rubric);
    expect(state.chosenForAssignment()).toBe(rubric);
    expect(state.consumeForAssignment()).toBe(rubric);
    expect(state.chosenForAssignment()).toBeNull();
    expect(state.consumeForAssignment()).toBeNull();
  });

  it('stays when the same teacher gets a new sign-in token', () => {
    state.useForNextAssignment(rubric);
    signIn('teacher-1', 'b');
    expect(state.consumeForAssignment()).toBe(rubric);
  });

  it('is never given to another teacher who signs in without a page reload', () => {
    state.useForNextAssignment(rubric);
    signIn('teacher-2', 'c');
    expect(state.chosenForAssignment()).toBeNull();
    expect(state.consumeForAssignment()).toBeNull();
    signIn('teacher-1', 'd');
    expect(state.consumeForAssignment()).toBeNull();   // dropped, not kept for later
  });

  it('is not given out when nobody is signed in', () => {
    state.useForNextAssignment(rubric);
    localStorage.removeItem('backend_jwt');
    expect(state.chosenForAssignment()).toBeNull();
  });

  it('a choice made while nobody was signed in is never given out', () => {
    localStorage.removeItem('backend_jwt');
    state.useForNextAssignment(rubric);
    expect(state.chosenForAssignment()).toBeNull();
    signIn('teacher-1', 'e');
    expect(state.chosenForAssignment()).toBeNull();
  });
});
