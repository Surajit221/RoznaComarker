import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LockedBlock } from './locked-block';
import { TRIAL_VIEW_MODE } from '../trial-view-mode';

/** A fixed placeholder, as the result page passes it: a heading, a number and a button that must never be reachable. */
@Component({
  imports: [LockedBlock],
  template: `<app-locked-block [label]="label()" [action]="action()"><h3>Overall Score</h3><span data-fake-number>–</span><button type="button" data-inside>Inside</button></app-locked-block>`,
})
class Host {
  readonly label = signal('Score');
  readonly action = signal(true);
}

describe('LockedBlock', () => {
  let fixture: ComponentFixture<Host>;
  const root = () => fixture.nativeElement as HTMLElement;
  const placeholder = () => root().querySelector('[data-locked-placeholder]') as HTMLElement;
  const overlay = () => root().querySelector('[data-locked-overlay]') as HTMLElement;
  const link = () => overlay().querySelector('a') as HTMLAnchorElement | null;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [Host], providers: [provideRouter([])] });
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  it('hides the placeholder from screen readers and makes it inert: nothing inside takes the focus', () => {
    expect(placeholder()).withContext('placeholder').not.toBeNull();
    expect(placeholder().getAttribute('aria-hidden')).toBe('true');
    expect(placeholder().hasAttribute('inert')).toBeTrue();
    expect(placeholder().contains(root().querySelector('[data-inside]'))).toBeTrue();
    (root().querySelector('[data-inside]') as HTMLButtonElement).focus();
    expect(document.activeElement).not.toBe(root().querySelector('[data-inside]'));
  });

  it('blurs the placeholder, and it cannot be selected or clicked', () => {
    const style = getComputedStyle(placeholder());
    expect(style.filter).toContain('blur');
    expect(style.userSelect).toBe('none');
    expect(style.pointerEvents).toBe('none');
  });

  it('shows what is locked, says "Create a free account to see your full result" and offers a free account, outside the inert part', () => {
    expect(overlay()).withContext('overlay').not.toBeNull();
    expect(placeholder().contains(overlay())).toBeFalse();
    expect(overlay().querySelector('[data-locked-label]')!.textContent!.trim()).toBe('Score');
    expect(overlay().querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(overlay().querySelector('[data-locked-reason]')!.textContent!.trim()).toBe('Create a free account to see your full result');
    expect([link()!.textContent!.trim(), link()!.getAttribute('href')]).toEqual(['Create a free account', '/register']);
    link()!.focus();
    expect(document.activeElement).toBe(link());
    expect(root().textContent).not.toMatch(/\bunlock/i);
  });

  it('names the whole block for screen readers by what is locked', () => {
    const group = root().querySelector('[data-locked-block]')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Score: Create a free account to see your full result');
  });

  it('without an action shows only what is locked (for the locked words line)', () => {
    fixture.componentInstance.label.set('+64 more words not marked in the free try');
    fixture.componentInstance.action.set(false);
    fixture.detectChanges();
    expect(overlay().querySelector('[data-locked-label]')!.textContent!.trim()).toBe('+64 more words not marked in the free try');
    expect(overlay().querySelector('[data-locked-reason]')).toBeNull();
    expect(link()).toBeNull();
    expect(placeholder().getAttribute('aria-hidden')).toBe('true');
    expect(placeholder().hasAttribute('inert')).toBeTrue();
  });
});

describe('LockedBlock of a kept try', () => {
  it('says only that the part is not in this preview, and offers no account', () => {
    TestBed.configureTestingModule({ imports: [Host], providers: [provideRouter([]), { provide: TRIAL_VIEW_MODE, useValue: { kept: true } }] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-locked-reason]')!.textContent!.trim()).toBe('Not part of this preview');
    expect(root.querySelector('[data-locked-block]')!.getAttribute('aria-label')).toBe('Score: Not part of this preview');
    expect(root.querySelector('[data-locked-overlay] a')).toBeNull();
  });
});
