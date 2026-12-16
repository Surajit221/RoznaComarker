import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';

import { MyProfilePages } from './my-profile-pages';
import { authenticatedUserProviders, httpTestingProviders, routedComponentProviders, verifyHttpRequestsAfterEach } from '../../../../testing/standalone-test-providers';

describe('MyProfilePages', () => {
  afterEach(verifyHttpRequestsAfterEach);
  let component: MyProfilePages;
  let fixture: ComponentFixture<MyProfilePages>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyProfilePages], providers: [...routedComponentProviders(), ...httpTestingProviders,
        ...authenticatedUserProviders('teacher')]
    })
    .compileComponents();

    fixture = TestBed.createComponent(MyProfilePages);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await Promise.resolve();
    TestBed.inject(HttpTestingController).expectOne('http://localhost:5000/api/classes/mine?status=active')
      .flush({ success: true, data: [] });
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('the Account type texts are true: classes and submissions do not stop a role change', () => {
    component.activeTab = 'security';
    for (const desktop of [true, false]) {   // the page has a desktop copy and a phone copy
      component.device = { isDesktop: () => desktop, isTablet: () => false, isMobile: () => !desktop } as unknown as MyProfilePages['device'];
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      const texts = [...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-role-section] p')].map(p => (p.textContent || '').replace(/\s+/g, ' ').trim());
      expect(texts).withContext(desktop ? 'desktop' : 'phone').toEqual(['Your account is a teacher account. You can switch between student and teacher yourself, '
        + 'unless your paid subscription still renews or you have a role in an institution.']);
    }
  });

  it('has no AI Intelligence tab: AI grading settings now belong to each writing and speaking assignment', () => {
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).not.toContain('AI Intelligence');
    expect(text).not.toContain('AI Grading Intelligence');
    expect((fixture.nativeElement as HTMLElement).querySelector('[formControlName="strictness"]')).toBeNull();
    expect((component as any).aiConfigForm).toBeUndefined();
    expect((component as any).onSaveAiConfig).toBeUndefined();
  });

  it('saving classroom defaults sends no AI settings', async () => {
    const update = spyOn((component as any).auth, 'updateMeProfile').and.resolveTo({});
    await component.onSaveClassroomDefaults();
    expect(update).toHaveBeenCalledTimes(1);
    expect(Object.keys(update.calls.mostRecent().args[0] as object)).toEqual(['classroomDefaults']);
  });
});
