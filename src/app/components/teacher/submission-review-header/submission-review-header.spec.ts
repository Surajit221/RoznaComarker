import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SubmissionReviewHeader } from './submission-review-header';

@Component({
  imports: [SubmissionReviewHeader],
  template: `
    <main class="host">
      <app-submission-review-header [studentName]="name" [showEmail]="showEmail" [email]="email" [studentId]="id"
        [canGoPrev]="prev" [canGoNext]="next" (previous)="moves.push('previous')" (next)="moves.push('next')">
        <button type="button" class="btn-primary" data-own-action>View All Submission</button>
        <button type="button" class="btn-danger">Back to class</button>
        <p identity-extra data-extra>extra line</p>
      </app-submission-review-header>
    </main>`
})
class HostPage {
  name = 'Ana Lima'; showEmail = false; email: string | null = null; id = 'stu1'; prev = true; next = false; moves: string[] = [];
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
  it('Previous and Next: disabled at the ends, emit when pressed', () => {
    const [prev, next] = [dom().querySelector<HTMLButtonElement>('.submission-navigation > button.btn-warning')!, dom().querySelector<HTMLButtonElement>('.submission-navigation > button.btn-primary')!];
    expect(prev.disabled).toBeFalse();
    expect(next.disabled).toBeTrue();
    prev.click(); next.click();
    expect(fixture.componentInstance.moves).toEqual(['previous']);
  });
});
