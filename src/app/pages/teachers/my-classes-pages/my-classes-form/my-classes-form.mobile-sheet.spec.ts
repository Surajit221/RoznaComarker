import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { MyClassesForm } from './my-classes-form';
import { BottomsheetDialog } from '../../../../shared/bottomsheet-dialog/bottomsheet-dialog';
import { routedHttpTestProviders } from '../../../../testing/routed-http-test.providers';
import { referenceFilesOffProviders } from '../../../../../testing/standalone-test-providers';
import { ClassApiService } from '../../../../api/class-api.service';
import { AlertService } from '../../../../services/alert.service';
import { DeviceService } from '../../../../services/device.service';

class FakeViewport extends EventTarget {
  constructor(public height: number, public offsetTop = 0) { super(); }
  move(height: number): void { this.height = height; this.dispatchEvent(new Event('resize')); }
}

/** The phone Create Class sheet as My Classes renders it. */
@Component({
  standalone: true,
  imports: [BottomsheetDialog, MyClassesForm],
  template: `<app-bottomsheet-dialog [open]="true"><h2 data-title class="text-2xl font-bold mb-3">Create A New Class</h2><app-my-classes-form></app-my-classes-form></app-bottomsheet-dialog>`
})
class CreateClassSheet {}

describe('MyClassesForm in the phone Create Class sheet', () => {
  let fixture: ComponentFixture<CreateClassSheet>;
  let viewport: FakeViewport;
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const q = <T extends HTMLElement>(selector: string) => fixture.nativeElement.querySelector(selector) as T;
  const panel = () => q<HTMLElement>('[data-sheet-panel]');
  const actions = () => q<HTMLElement>('form [data-sheet-actions]');
  const box = (el: Element) => el.getBoundingClientRect();

  async function render(height: number) {
    viewport = new FakeViewport(height);
    spyOn(BottomsheetDialog.prototype as unknown as { readViewport: () => unknown }, 'readViewport').and.callFake(() => viewport);
    await TestBed.configureTestingModule({
      imports: [CreateClassSheet],
      providers: [...routedHttpTestProviders(), ...referenceFilesOffProviders,
        { provide: ClassApiService, useValue: jasmine.createSpyObj('ClassApiService', ['createClass', 'updateClass']) },
        { provide: AlertService, useValue: jasmine.createSpyObj('AlertService', ['showError', 'showSuccess']) },
        { provide: DeviceService, useValue: { isDesktop: () => false, isTablet: () => false, isMobile: () => true } }]
    }).compileComponents();
    fixture = TestBed.createComponent(CreateClassSheet);
    fixture.detectChanges();
    await sleep(20);
    fixture.detectChanges();
    await frame();
  }

  afterEach(() => fixture?.destroy());

  it('in a 360px-tall landscape screen: the title is on screen, the form has no height cap of its own, Submit and Cancel are pinned in view', async () => {
    await render(360);
    const form = q<HTMLFormElement>('form');
    expect(box(q('[data-title]')).top).toBeGreaterThanOrEqual(0);
    expect(getComputedStyle(form).maxHeight).toBe('none');
    expect(getComputedStyle(form).overflowY).toBe('visible');
    expect(getComputedStyle(actions()).position).toBe('sticky');
    for (const button of [...actions().querySelectorAll('button')]) {
      expect(box(button).top).toBeGreaterThanOrEqual(box(panel()).top);
      expect(box(button).bottom).withContext(`${button.textContent?.trim()} visible without scrolling`).toBeLessThanOrEqual(box(panel()).bottom);
    }
    expect([...actions().querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Submit', 'Cancel']);
    panel().scrollTop = panel().scrollHeight;
    await frame();
    const description = q<HTMLTextAreaElement>('textarea[formControlName="description"]');
    expect(box(description).bottom).withContext('the last field scrolls out from under the buttons').toBeLessThanOrEqual(box(actions()).top);
    panel().scrollTop = 0;
    await frame();
    expect(box(q('input[formControlName="className"]')).top).toBeGreaterThanOrEqual(box(panel()).top);
  });

  it('Submit and Cancel sit side by side in the pinned row, so it stays short', async () => {
    await render(360);
    const [submit, cancel] = [...actions().querySelectorAll('button')];
    expect(Math.round(box(submit).top)).toBe(Math.round(box(cancel).top));
    expect(getComputedStyle(actions()).backgroundColor).withContext('opaque: fields never show through the pinned row').toBe('rgb(255, 255, 255)');
    expect(box(actions()).height).toBeLessThanOrEqual(80);
  });

  it('with the keyboard open, the focused field stays visible and above the pinned buttons', async () => {
    await render(600);
    viewport.move(260);
    await frame();
    for (const selector of ['textarea[formControlName="description"]', 'input[formControlName="endDate"]', 'input[formControlName="className"]']) {
      const field = q<HTMLElement>(selector);
      field.focus();
      await frame();
      expect(box(field).top).withContext(`${selector} below the top of the sheet`).toBeGreaterThanOrEqual(box(panel()).top);
      expect(box(field).bottom).withContext(`${selector} above Submit/Cancel`).toBeLessThanOrEqual(box(actions()).top);
    }
  });

  it('in landscape with the keyboard open (very little height), the focused description is shown whole: the buttons stop being pinned and follow the form', async () => {
    await render(600);
    viewport.move(260);
    await frame();
    expect(getComputedStyle(actions()).position).withContext('260px: still pinned').toBe('sticky');
    const description = q<HTMLTextAreaElement>('textarea[formControlName="description"]');
    description.focus();
    viewport.move(180);
    await frame(); await frame();
    expect(getComputedStyle(actions()).position).withContext('180px: not pinned').toBe('static');
    expect(box(description).top).toBeGreaterThanOrEqual(box(panel()).top);
    expect(box(description).bottom).withContext('the whole box, where the caret goes, is on screen').toBeLessThanOrEqual(box(panel()).bottom);
    expect(box(description).bottom).withContext('not under Submit/Cancel').toBeLessThanOrEqual(box(actions()).top);
    panel().scrollTop = panel().scrollHeight;
    await frame();
    for (const button of [...actions().querySelectorAll('button')]) {
      expect(box(button).bottom).withContext(`${button.textContent?.trim()} reachable by scrolling`).toBeLessThanOrEqual(box(panel()).bottom);
      expect(box(button).top).toBeGreaterThanOrEqual(box(panel()).top);
    }
    viewport.move(600);
    await frame();
    expect(getComputedStyle(actions()).position).withContext('keyboard closed: pinned again').toBe('sticky');
  });
});
