import { ChangeDetectionStrategy, Component, Injectable, OnInit, Provider, inject, input } from '@angular/core';
import { HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { SimilarityPercentApiService } from '../../../api/similarity-percent-api.service';
import { WritingModelApiService } from '../../../api/writing-model-api.service';
import { CanonicalSubmissionResultCoordinator } from '../../../services/canonical-submission-result-coordinator.service';
import { GUEST_STUDENT_PROVIDERS, GuestStudentAccess } from '../../../services/guest-student-access.service';
import { MySubmissionPage } from '../../students/my-class-student-pages/detail-my-class-student-pages/my-submission-page/my-submission-page';

/**
 * The full result of a kept free try through the signed-in owner's own address. No guest link and no recovery session is ever sent: the
 * account's token goes along by itself (backend-request.util), and the server checks the owner on every call. `submissionId` is the try's id.
 */
@Injectable()
export class KeptTrialAccess extends GuestStudentAccess {
  override get headers(): HttpHeaders { return new HttpHeaders(); }
  override mediaHeaders(): HttpHeaders { return new HttpHeaders(); }
  override hasAccess(): boolean { return true; }
  override url(suffix: string): string { return `${environment.apiUrl}/trial/kept/${encodeURIComponent(this.submissionId)}/full/${suffix}`; }
}

/** The guest result's providers with the owner's access. A free try has no writing model and no similarity check, so neither is asked for. */
export const KEPT_TRIAL_PROVIDERS: Provider[] = [
  ...GUEST_STUDENT_PROVIDERS,
  { provide: GuestStudentAccess, useClass: KeptTrialAccess },
  { provide: WritingModelApiService, useValue: { forSubmission: () => Promise.resolve(null) } },
  { provide: SimilarityPercentApiService, useValue: { forSubmission: () => Promise.resolve(null) } },
  CanonicalSubmissionResultCoordinator,
];

/** The student's real result page, showing a kept free try's full result. */
@Component({
  selector: 'app-kept-trial-full',
  imports: [MySubmissionPage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<app-my-submission-page />',
  providers: KEPT_TRIAL_PROVIDERS,
})
export class KeptTrialFull implements OnInit {
  readonly trialId = input.required<string>();
  readonly role = input.required<'teacher' | 'student'>();
  private readonly access = inject(GuestStudentAccess);
  private readonly router = inject(Router);

  /** Before the result page starts: it reads the id when it is made. */
  ngOnInit(): void {
    this.access.submissionId = this.trialId();
    this.access.back = { label: 'Back to My Classes', go: () => void this.router.navigate(['/', this.role(), 'my-classes']) };
  }
}
