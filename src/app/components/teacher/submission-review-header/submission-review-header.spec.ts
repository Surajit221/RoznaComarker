import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SubmissionReviewHeader } from './submission-review-header';

@Component({
  imports: [SubmissionReviewHeader],
  template: `
    <main class="host">
      <app-submission-review-header [studentName]="name" [nameMissing]="missing" [showEmail]="showEmail" [email]="email" [studentId]="id"
        [canGoPrev]="prev" [canGoNext]="next" (previous)="moves.push('previous')" (next)="moves.push('next')">
        <button type="button" class="btn-primary" data-own-action>View All Submission</button>
        <button type="button" class="btn-danger">Back to class</button>
        <p identity-extra data-extra>extra line</p>
      </app-submission-review-header>
    </main>`
})
class HostPage {
  name = 'Ana Lima'; missing = false; showEmail = false; email: string | null = null; id = 'stu1'; prev = true; next = false; moves: string[] = [];
}

describe('SubmissionReviewHeader (the essay and speaking pages\' header)', () => {
  let fixture: ComponentFixture<HostPage>;
  const dom = () => fixture.nativeElement as HTMLElement;
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostPage] }).compileComponents();
    fixture = TestBed.createComponent(HostPage);
    fixture.detectChanges();
  });

  it('the essay markup: title, the page\'s own actions as direct children of the action row, the bar with Previous / identity / Next', () => {
    expect(dom().querySelector('header.submission-page-header > h1')!.textContent!.trim()).toBe('Student Submissions');
    const actions = dom().querySelector('.submission-page-actions')!;
    expect(actions.getAttribute('aria-label')).toBe('Submission actions');
    expect(Array.from(actions.children).map(c => c.textContent!.trim())).toEqual(['View All Submission', 'Back to class']);
    const bar = dom().querySelector('.submission-navigation')!;
    expect(Array.from(bar.children).map(c => c.tagName.toLowerCase())).toEqual(['button', 'div', 'button']);
    expect(bar.children[0].textContent!.trim()).toBe('Previous');
    expect(bar.children[2].textContent!.trim()).toBe('Next');
  });
  it('adds no box of its own (display: contents)', () => {
    document.body.appendChild(fixture.nativeElement);
    expect(getComputedStyle(dom().querySelector('app-submission-review-header')!).display).toBe('contents');
    (fixture.nativeElement as HTMLElement).remove();
  });
  it('identity: the name, the email line only when asked, the extra line, and the ID line', () => {
    const lines = () => Array.from(dom().querySelectorAll('.submission-student-identity > p')).map(p => p.textContent!.trim());
    expect(lines()).toEqual(['Ana Lima', 'extra line', 'ID:stu1']);
    fixture.componentInstance.showEmail = true; fixture.componentInstance.email = 'guest@example.com'; fixture.componentInstance.id = '';
    fixture.detectChanges();
    expect(lines()).toEqual(['Ana Lima', 'guest@example.com', 'extra line', 'ID:']);
  });
  it('a missing name is marked (its words say it, the style only follows)', () => {
    const name = () => dom().querySelector('[data-student-name]')!;
    expect(name().classList).not.toContain('submission-student-name--missing');
    fixture.componentInstance.name = 'Name not provided'; fixture.componentInstance.missing = true;
    fixture.detectChanges();
    expect(name().textContent!.trim()).toBe('Name not provided');
    expect(name().classList).toContain('submission-student-name--missing');
  });
  it('at every width, a long name wraps between words, a word longer than the line is split, and the buttons keep their size', () => {
    const css = [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules].filter(rule => rule.type !== CSSRule.IMPORT_RULE).map(rule => rule.cssText); } catch { return []; } }).join('\n');
    // The utility classes the markup uses (the global stylesheet may not be loaded in unit tests).
    const utilities = '.flex{display:flex}.flex-row{flex-direction:row}.flex-col{flex-direction:column}.justify-between{justify-content:space-between}'
      + '.items-center{align-items:center}.text-2xl{font-size:1.5rem;line-height:2rem}.font-bold{font-weight:700}.p-4{padding:1rem}*{box-sizing:border-box}';
    for (const width of [320, 390, 768, 900, 1280]) {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;left:0;top:0;height:900px;border:0;width:${width}px`;
      document.body.appendChild(frame);
      try {
        const doc = frame.contentDocument!;
        const measure = (name: string) => {
          fixture.componentInstance.name = name;
          fixture.detectChanges();
          doc.body.style.margin = '0';
          doc.head.innerHTML = ''; doc.body.innerHTML = '';
          const style = doc.createElement('style'); style.textContent = `${utilities}\n${css}`; doc.head.appendChild(style);
          const page = doc.createElement('main'); page.className = 'submission-review-page';
          page.appendChild(dom().querySelector('app-submission-review-header')!.cloneNode(true));
          doc.body.appendChild(page);
          const bar = doc.querySelector('.submission-navigation')!, line = doc.querySelector('[data-student-name]')!;
          const split = [...(line.firstChild as Text).data.matchAll(/\S+/g)].filter(match => {
            const range = doc.createRange(); range.setStart(line.firstChild!, match.index!); range.setEnd(line.firstChild!, match.index! + match[0].length);
            return new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1;
          }).map(match => match[0]);
          return { split, page: doc.documentElement.scrollWidth, bar: bar.scrollWidth - bar.clientWidth,
            inside: line.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 1 && line.scrollWidth <= line.clientWidth + 1,
            buttons: [...bar.querySelectorAll<HTMLElement>(':scope > button')].map(b => Math.round(b.getBoundingClientRect().width)) };
        };
        const short = measure('Ana');
        const long = measure('Maximiliana Featherstonehaugh de la Santisima Trinidad Montgomery Fitzgerald Cholmondeley Beauchamp');
        expect(long).withContext(`${width}: long name`).toEqual({ ...short, split: [] });
        const word = measure('x'.repeat(200));
        // Beside the name from 768px up: centred, with a gap to both buttons.
        if (width >= 768) {
          const bar = doc.querySelector('.submission-navigation')!, line = doc.querySelector('[data-student-name]')!.getBoundingClientRect();
          const [previous, next] = [...bar.querySelectorAll(':scope > button')].map(b => b.getBoundingClientRect());
          expect([line.left - previous.right, next.left - line.right].map(gap => gap >= 15)).withContext(`${width}: gaps`).toEqual([true, true]);
          expect(doc.defaultView!.getComputedStyle(doc.querySelector('[data-student-name]')!).textAlign).toBe('center');
        }
        expect(word).withContext(`${width}: one long word`).toEqual({ ...short, split: ['x'.repeat(200)] });
        expect(short.page).withContext(`${width}`).toBeLessThanOrEqual(width);
        expect(short.inside).toBeTrue();
      } finally { frame.remove(); }
    }
  });
  it('Previous and Next: disabled at the ends, emit when pressed', () => {
    const [prev, next] = [dom().querySelector<HTMLButtonElement>('.submission-navigation > button.btn-warning')!, dom().querySelector<HTMLButtonElement>('.submission-navigation > button.btn-primary')!];
    expect(prev.disabled).toBeFalse();
    expect(next.disabled).toBeTrue();
    prev.click(); next.click();
    expect(fixture.componentInstance.moves).toEqual(['previous']);
  });
});
