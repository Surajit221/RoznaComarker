import { ComponentFixture, TestBed } from '@angular/core/testing';

import { MyProfileStudentPages } from './my-profile-student-pages';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../testing/standalone-test-providers';

describe('MyProfileStudentPages', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let component: MyProfileStudentPages;
  let fixture: ComponentFixture<MyProfileStudentPages>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyProfileStudentPages], providers: [...routedComponentProviders(), ...httpTestingProviders,
        ...authenticatedUserProviders('student')]
    })
    .compileComponents();

    fixture = TestBed.createComponent(MyProfileStudentPages);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('the Account type texts are true: classes and submissions do not stop a role change', () => {
    component.activeTab = 'security';
    for (const desktop of [true, false]) {   // the page has a desktop copy and a phone copy
      component.device = { isDesktop: () => desktop, isTablet: () => false, isMobile: () => !desktop } as unknown as MyProfileStudentPages['device'];
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      const texts = [...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-role-section] p')].map(p => (p.textContent || '').replace(/\s+/g, ' ').trim());
      expect(texts).withContext(desktop ? 'desktop' : 'phone').toEqual(['Your account is a student account. You can switch between student and teacher yourself.']);
    }
  });
});
