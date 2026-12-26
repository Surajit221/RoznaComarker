import { Routes } from '@angular/router';
import { DashboardLayout } from '../../layouts/dashboard-layout/dashboard-layout';
import { DashboardTeacherPages } from './dashboard-teacher-pages/dashboard-teacher-pages';
import { MyClassesPages } from './my-classes-pages/my-classes-pages';
import { DetailMyClassesPages } from './my-classes-pages/detail-my-classes-pages/detail-my-classes-pages';
import { StudentProfilePages } from './my-classes-pages/detail-my-classes-pages/student-profile-pages/student-profile-pages';
import { StudentSubmissionPages } from './my-classes-pages/detail-my-classes-pages/student-submission-pages/student-submission-pages';
import { MyNotificationPages } from './my-notification-pages/my-notification-pages';
import { MyProfilePages } from './my-profile-pages/my-profile-pages';
import { ReportPages } from './report-pages/report-pages';
import { TeacherGuard } from '../../auth/teacher.guard';
import { RubricLibraryPage } from './rubric-library/rubric-library';
import { unsavedWorkGuard } from '../../core/app-update/unsaved-work';
import { TeacherSpeakingSubmissionPage } from './my-classes-pages/detail-my-classes-pages/speaking-submission-page/teacher-speaking-submission-page';
export const TEACHER_ROUTE: Routes = [
  {
    path: 'teacher',
    component: DashboardLayout,
    canActivate: [TeacherGuard],
    children: [
      { path: 'dashboard', component: DashboardTeacherPages },
      { path: 'my-classes', component: MyClassesPages },
      // A free try kept in the account (client request 2, 2027-01).
      { path: 'free-try', data: { role: 'teacher' }, loadComponent: () => import('../free-trial/kept-trial-page/kept-trial-page').then((m) => m.KeptTrialPage) },
      { path: 'my-notification', component: MyNotificationPages },
      { path: 'my-profile', component: MyProfilePages },
      { path: 'reports', component: ReportPages },
      { path: 'rubrics', component: RubricLibraryPage },
      { path: 'institution', loadComponent: () => import('./institution/institution').then((m) => m.InstitutionPage) },
      { path: 'assignment-report/:assignmentId', loadComponent: () => import('./assignment-report/assignment-report').then((m) => m.AssignmentReportPage) },
      { path: 'my-classes/detail/student-profile/:studentId', component: StudentProfilePages },
      { path: 'my-classes/detail/student-submissions/:studentId', component: StudentSubmissionPages, canDeactivate: [unsavedWorkGuard] },
      { path: 'my-classes/detail/speaking-submission/:submissionId', component: TeacherSpeakingSubmissionPage, canDeactivate: [unsavedWorkGuard] },
      { path: 'my-classes/detail/:slug', component: DetailMyClassesPages, canDeactivate: [unsavedWorkGuard] },
    ],
  },
];
