import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { signal } from '@angular/core';

import { DetailMyClassesPages } from './detail-my-classes-pages';
import { GuestSubmissionFeature } from '../../../../services/guest-submission-feature.service';
import { AudioConfigService } from '../../../../services/audio-config.service';
import { SpeakingAssignmentsFacade } from '../../../../services/speaking-assignments.facade';
import { AssignmentForm } from './assignment-form/assignment-form';
import { SpeakingAssignmentForm } from '../../../../components/teacher/speaking-assignment-form/speaking-assignment-form';
import { SettingsReevaluationDialog } from '../../../../components/teacher/settings-reevaluation-dialog/settings-reevaluation-dialog';
import { authenticatedUserProviders, httpTestingProviders, referenceFilesOffProviders, routedComponentProviders } from '../../../../../testing/standalone-test-providers';

// After an edit that saved changed AI settings, the page asks whether to re-evaluate the submissions graded with the old ones (the dialog
// decides whether there is anything to ask about). Every form host (desktop modal and phone/tablet sheet, writing and speaking) is wired.
describe('DetailMyClassesPages re-evaluate after an AI settings change', () => {
  let fixture: ComponentFixture<DetailMyClassesPages>;
  let component: DetailMyClassesPages;

  for (const desktop of [true, false]) {
    for (const kind of ['writing', 'speaking'] as const) {
      it(`${desktop ? 'modal' : 'sheet'}, ${kind}: aiGradingSaved offers the re-evaluation for that assignment`, fakeAsync(() => {
        TestBed.configureTestingModule({
          imports: [DetailMyClassesPages],
          providers: [{ provide: GuestSubmissionFeature, useValue: { enabled: () => false, state: () => 'disabled', load: () => Promise.resolve(false), settled: () => Promise.resolve('disabled') } },
            { provide: AudioConfigService, useValue: { enabled: signal(true), maxMinutes: signal(7), load: () => Promise.resolve() } },
            ...routedComponentProviders(), ...httpTestingProviders, ...referenceFilesOffProviders, ...authenticatedUserProviders('teacher')]
        }).compileComponents();
        fixture = TestBed.createComponent(DetailMyClassesPages);
        component = fixture.componentInstance;
        spyOn(component.device, 'isDesktop').and.returnValue(desktop);
        spyOn(component.device, 'isMobile').and.returnValue(!desktop);
        spyOn(component.device, 'isTablet').and.returnValue(false);
        fixture.detectChanges();
        // The page's own dialog (the submissions view it hosts has its own, for its note).
        const dialogs = fixture.debugElement.queryAll(el => el.componentInstance instanceof SettingsReevaluationDialog
          && el.nativeElement.parentElement === fixture.nativeElement);
        expect(dialogs.length).toBe(1);
        const offer = spyOn(dialogs[0].componentInstance as SettingsReevaluationDialog, 'offer').and.resolveTo(true);

        const host = fixture.nativeElement as HTMLElement;
        Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent!.trim() === (desktop ? 'Create Assignment' : '+ Assignment'))!.click();
        fixture.detectChanges(); tick(); fixture.detectChanges();
        TestBed.inject(SpeakingAssignmentsFacade).choose(kind);
        fixture.detectChanges();
        const type = kind === 'speaking' ? SpeakingAssignmentForm : AssignmentForm;
        const form = fixture.debugElement.query(el => el.componentInstance instanceof type)!.componentInstance as AssignmentForm | SpeakingAssignmentForm;
        form.aiGradingSaved.emit('a77');
        expect(offer).toHaveBeenCalledOnceWith('a77');
        flush();
      }));
    }
  }
});
