// The essay result page's back button for a guest: "Back to my submissions" when the result was opened from the recovery portal list
// (also after a refresh), going to the list while the portal session is valid and to /recover once it has expired. Other guests keep
// "Back To Assignment", signed-in students "Back To Student Profile".
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { FormBuilder } from '@angular/forms';
import { MySubmissionPage } from './my-submission-page';
import { GuestStudentAccess } from '../../../../../services/guest-student-access.service';
import { RecoveryPortalService } from '../../../../../services/recovery-portal.service';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders } from '../../../../../../testing/standalone-test-providers';

const SUB = 'e'.repeat(24);

function make({ guest = true, opened = false, session = true }: { guest?: boolean; opened?: boolean; session?: boolean }) {
  sessionStorage.clear();
  TestBed.configureTestingModule({ providers: [...routedComponentProviders({ submissionId: SUB }), ...httpTestingProviders,
    ...authenticatedUserProviders('student'), ...(guest ? [GuestStudentAccess] : [])] });
  if (guest) TestBed.inject(GuestStudentAccess).submissionId = SUB;
  if (opened) sessionStorage.setItem('comarker:recovery-opened', JSON.stringify([SUB]));   // remembered earlier in this tab (survives a refresh)
  if (session) sessionStorage.setItem('comarker:recovery-session', JSON.stringify({ session: 'S'.repeat(43), until: Date.now() + 600000 }));
  const router = TestBed.inject(Router);
  const byUrl = spyOn(router, 'navigateByUrl').and.resolveTo(true);
  const navigate = spyOn(router, 'navigate').and.resolveTo(true);
  const page = TestBed.runInInjectionContext(() => new MySubmissionPage(router, TestBed.inject(FormBuilder)));
  return { page, byUrl, navigate, portal: TestBed.inject(RecoveryPortalService) };
}

describe('MySubmissionPage: guest back navigation', () => {
  afterEach(() => sessionStorage.clear());

  it('opened from the portal: "Back to my submissions" goes to the list', () => {
    const { page, byUrl, navigate } = make({ opened: true });
    expect(page.backNavigationLabel).toBe('Back to my submissions');
    page.toBack();
    expect(byUrl).toHaveBeenCalledOnceWith('/recover/portal');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opened from the portal, session expired: to /recover to ask for a new link', () => {
    const { page, byUrl } = make({ opened: true, session: false });
    expect(page.backNavigationLabel).toBe('Back to my submissions');
    page.toBack();
    expect(byUrl).toHaveBeenCalledOnceWith('/recover');
  });

  it('a guest who opened their own emailed link keeps "Back To Assignment" (to the assignment QR page)', () => {
    const { page, byUrl, navigate } = make({ opened: false });
    expect(page.backNavigationLabel).toBe('Back To Assignment');
    page.assignment = { qrToken: 'qr-1' } as NonNullable<typeof page.assignment>;
    page.toBack();
    expect(navigate).toHaveBeenCalledOnceWith(['/student/assignments/qr', 'qr-1']);
    expect(byUrl).not.toHaveBeenCalled();
  });

  it('a signed-in student is unchanged, even in a tab that once used the portal', () => {
    const { page, byUrl } = make({ guest: false, opened: true });
    expect(page.backNavigationLabel).toBe('Back To Student Profile');
    page.toBack();
    expect(byUrl).not.toHaveBeenCalled();
  });
});
