import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { BottomsheetDialog } from './bottomsheet-dialog';

/** Stands in for window.visualViewport: the part of the page a phone shows (smaller while the on-screen keyboard is open). */
class FakeViewport extends EventTarget {
  constructor(public height: number, public offsetTop = 0) { super(); }
  move(height: number, offsetTop = 0): void { this.height = height; this.offsetTop = offsetTop; this.dispatchEvent(new Event('resize')); }
}

@Component({
  standalone: true,
  imports: [BottomsheetDialog],
  template: `
    <app-bottomsheet-dialog [open]="open">
      <h2 data-title>Sheet title</h2>
      <input data-top aria-label="First field" />
      <div style="height: 500px"></div>
      <input data-low aria-label="Low field" />
      <div style="height: 40px"></div>
      <textarea data-tall aria-label="Tall field" style="display: block; height: 400px"></textarea>
      <div data-sheet-actions style="position: sticky; bottom: 0; height: 56px; background: #fff"><button type="button">Submit</button></div>
    </app-bottomsheet-dialog>`
})
class Host { open = false; }

describe('BottomsheetDialog on a small or keyboard-shrunk screen', () => {
  let fixture: ComponentFixture<Host>;
  let viewport: FakeViewport | null;
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const q = <T extends HTMLElement>(selector: string) => fixture.nativeElement.querySelector(selector) as T;
  const backdrop = () => q<HTMLElement>('[data-sheet-backdrop]');
  const panel = () => q<HTMLElement>('[data-sheet-panel]');
  const rect = (selector: string) => q<HTMLElement>(selector).getBoundingClientRect();

  async function open(fake: FakeViewport | null) {
    viewport = fake;
    TestBed.configureTestingModule({ imports: [Host] });
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const sheet = fixture.debugElement.query(By.directive(BottomsheetDialog)).componentInstance as BottomsheetDialog;
    spyOn(sheet as unknown as { readViewport: () => unknown }, 'readViewport').and.callFake(() => viewport);
    fixture.componentInstance.open = true;
    fixture.detectChanges();
    await sleep(20);
    fixture.detectChanges();
    await frame();
  }

  afterEach(() => fixture?.destroy());

  it('fits the sheet to the visible part of the screen and follows it while the keyboard opens and closes', async () => {
    const fake = new FakeViewport(300);
    await open(fake);
    expect(backdrop().style.top).toBe('0px');
    expect(backdrop().style.height).toBe('300px');
    expect(panel().getBoundingClientRect().height).toBeLessThanOrEqual(300);
    expect(getComputedStyle(panel()).overflowY).toBe('auto');
    expect(rect('[data-title]').top).withContext('the title stays on screen').toBeGreaterThanOrEqual(backdrop().getBoundingClientRect().top);
    fake.move(200, 40);                                           // keyboard open, the page panned by 40px
    await frame();
    expect(backdrop().style.top).toBe('40px');
    expect(backdrop().style.height).toBe('200px');
    expect(panel().getBoundingClientRect().height).toBeLessThanOrEqual(200);
    expect(panel().getBoundingClientRect().top).toBeGreaterThanOrEqual(40);
    fake.move(600, 0);                                            // keyboard closed
    await frame();
    expect(backdrop().style.height).toBe('600px');
  });

  it('pads the bottom of the sheet for the home indicator and scrolls inside, never past the screen', async () => {
    await open(new FakeViewport(300));
    expect(parseFloat(getComputedStyle(panel()).paddingBottom)).toBeGreaterThanOrEqual(16);
    expect(panel().scrollHeight).toBeGreaterThan(panel().clientHeight);
    expect(getComputedStyle(panel()).overscrollBehaviorY).toBe('contain');
  });

  it('without visualViewport (older browsers) the sheet still fits the window', async () => {
    await open(null);
    expect(backdrop().style.height).toBe('');
    expect(panel().getBoundingClientRect().height).toBeLessThanOrEqual(window.innerHeight);
    expect(panel().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  });

  it('keeps the focused field visible and above the pinned buttons, also when the keyboard then shrinks the screen', async () => {
    const fake = new FakeViewport(300);
    await open(fake);
    q<HTMLInputElement>('[data-low]').focus();
    await frame();
    expect(rect('[data-low]').bottom).withContext('above the pinned buttons').toBeLessThanOrEqual(rect('[data-sheet-actions]').top);
    expect(rect('[data-low]').top).toBeGreaterThanOrEqual(panel().getBoundingClientRect().top);
    fake.move(180);
    await frame(); await frame();
    expect(rect('[data-low]').bottom).withContext('still above after the screen shrank').toBeLessThanOrEqual(rect('[data-sheet-actions]').top);
    expect(rect('[data-low]').top).toBeGreaterThanOrEqual(panel().getBoundingClientRect().top);
    q<HTMLInputElement>('[data-top]').focus();
    await frame();
    expect(rect('[data-top]').top).withContext('a field above the visible part scrolls back into view').toBeGreaterThanOrEqual(panel().getBoundingClientRect().top);
    expect(rect('[data-top]').bottom).toBeLessThanOrEqual(rect('[data-sheet-actions]').top);
  });

  it('brings an already focused field back into view when the screen changes (the keyboard opens after the sheet was scrolled)', async () => {
    const fake = new FakeViewport(300);
    await open(fake);
    q<HTMLInputElement>('[data-top]').focus();
    await frame();
    panel().scrollTop = 400;                                     // the focused field is now above the visible part
    await frame();
    expect(rect('[data-top]').bottom).toBeLessThan(panel().getBoundingClientRect().top);
    fake.move(220);
    await frame(); await frame();
    expect(rect('[data-top]').top).toBeGreaterThanOrEqual(panel().getBoundingClientRect().top);
    expect(rect('[data-top]').bottom).toBeLessThanOrEqual(rect('[data-sheet-actions]').top);
  });

  it('shows the top of a field taller than the space left (where typing starts)', async () => {
    const fake = new FakeViewport(300);
    await open(fake);
    q<HTMLTextAreaElement>('[data-tall]').focus();
    await frame();
    for (const start of ['top hidden', 'top visible, bottom under the buttons']) {
      panel().scrollTop = start === 'top hidden' ? panel().scrollHeight
        : panel().scrollTop + rect('[data-tall]').top - panel().getBoundingClientRect().top - 20;
      await frame();
      if (start !== 'top hidden') expect(rect('[data-tall]').bottom).toBeGreaterThan(rect('[data-sheet-actions]').top);
      fake.move(fake.height === 260 ? 250 : 260);
      await frame(); await frame();
      expect(rect('[data-tall]').top).withContext(start).toBeGreaterThanOrEqual(panel().getBoundingClientRect().top);
      expect(rect('[data-tall]').top).withContext(start).toBeLessThan(panel().getBoundingClientRect().top + 16);
    }
  });

  it('leaves a focused pinned button where it is', async () => {
    await open(new FakeViewport(300));
    const before = panel().scrollTop;
    q<HTMLButtonElement>('[data-sheet-actions] button').focus();
    await frame();
    expect(panel().scrollTop).toBe(before);
  });

  it('stops following the screen once closed, and on destroy', async () => {
    const fake = new FakeViewport(300);
    const removed = spyOn(fake, 'removeEventListener').and.callThrough();
    await open(fake);
    fixture.componentInstance.open = false;
    fixture.detectChanges();
    await sleep(320);
    fixture.detectChanges();
    expect(backdrop()).toBeNull();
    expect(removed.calls.allArgs().map((args) => args[0]).sort()).toEqual(['resize', 'scroll']);
    expect(() => fake.move(100)).not.toThrow();
    removed.calls.reset();
    fixture.componentInstance.open = true;
    fixture.detectChanges();
    await sleep(20);
    fixture.detectChanges();
    expect(backdrop().style.height).withContext('reopened: fitted to the screen as it is now').toBe('100px');
    fixture.destroy();
    expect(removed.calls.allArgs().map((args) => args[0]).sort()).toEqual(['resize', 'scroll']);
  });
});
