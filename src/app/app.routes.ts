import { Routes } from '@angular/router';
import { TeacherGuard } from './auth/teacher.guard';
import { AdminGuard } from './auth/admin.guard';
import { AdminLayout } from './layouts/admin-layout/admin-layout';
import { unsavedWorkGuard } from './core/app-update/unsaved-work';

export const routes: Routes = [
  { path: 'student/assignments/qr/:qrToken', loadComponent: () =>
    import('./pages/students/guest-submission/guest-submission').then(m => m.GuestSubmissionPage) },
  { path: 'guest/results/:submissionId', loadComponent: () =>
    import('./pages/students/guest-submission/guest-submission').then(m => m.GuestSubmissionPage) },
  // Guests on a speaking assignment (stage 10b): the guest link and QR code (the essay address plus /speaking), and the emailed result link.
  { path: 'student/assignments/qr/:qrToken/speaking', loadComponent: () =>
    import('./pages/students/guest-speaking/guest-speaking').then(m => m.GuestSpeakingPage) },
  { path: 'guest/speaking/:submissionId', loadComponent: () =>
    import('./pages/students/guest-speaking/guest-speaking').then(m => m.GuestSpeakingPage) },
  // Multi-assignment recovery portal (guest submissions): ask for a link, and the emailed link's target.
  { path: 'recover', data: { mode: 'request' }, loadComponent: () =>
    import('./pages/recovery/recovery-portal').then(m => m.RecoveryPortalPage) },
  { path: 'recover/portal', data: { mode: 'portal' }, loadComponent: () =>
    import('./pages/recovery/recovery-portal').then(m => m.RecoveryPortalPage) },
  // One free try without an account (the server decides whether it is offered).
  { path: 'try', canDeactivate: [unsavedWorkGuard], loadComponent: () => import('./pages/free-trial/free-trial').then(m => m.FreeTrialPage) },
  { path: 'institution/invites/:token', canActivate: [TeacherGuard], loadComponent: () =>
    import('./pages/teachers/institution/institution-invite').then((m) => m.InstitutionInvitePage) },
  {
    path: 'admin',
    canActivate: [AdminGuard],
    component: AdminLayout,
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'credits' },
      { path: 'credits', loadComponent: () => import('./pages/admin/admin-credits').then((m) => m.AdminCredits) },
      { path: 'pricing', loadComponent: () => import('./pages/admin/admin-pricing').then((m) => m.AdminPricing) },
      { path: 'billing', loadComponent: () => import('./pages/admin/admin-billing').then((m) => m.AdminBilling) },
      { path: 'retention', loadComponent: () => import('./pages/admin/admin-retention').then((m) => m.AdminRetention) },
      { path: 'retention-operations', loadComponent: () => import('./pages/admin/admin-retention-operations').then((m) => m.AdminRetentionOperations) },
      { path: 'accounts', loadComponent: () => import('./pages/admin/admin-accounts').then((m) => m.AdminAccounts) },
    ],
  },
  {
    path: 'checkout/starter',
    canActivate: [TeacherGuard],
    loadComponent: () => import('./pages/checkout/checkout').then((m) => m.CheckoutComponent),
  },
  {
    path: 'checkout/success',
    canActivate: [TeacherGuard],
    loadComponent: () => import('./pages/checkout/checkout-success').then((m) => m.CheckoutSuccessComponent),
  },
  {
    path: 'checkout/cancel',
    canActivate: [TeacherGuard],
    loadComponent: () => import('./pages/checkout/checkout-cancel').then((m) => m.CheckoutCancelComponent),
  },
  {
    path: 'checkout/change-plan',
    canActivate: [TeacherGuard],
    loadComponent: () => import('./pages/checkout/change-plan-checkout').then((m) => m.ChangePlanCheckoutComponent),
  },
  { path: 'billing/paypal/success', canActivate: [TeacherGuard], loadComponent: () =>
    import('./pages/checkout/checkout-success').then((m) => m.CheckoutSuccessComponent) },
  { path: 'billing/paypal/cancel', canActivate: [TeacherGuard], loadComponent: () =>
    import('./pages/checkout/checkout-cancel').then((m) => m.CheckoutCancelComponent) },
  { path: 'billing/paypal/manage', canActivate: [TeacherGuard], loadComponent: () =>
    import('./pages/paypal-manage/paypal-manage').then((m) => m.PayPalManageComponent) },
  { path: 'billing/paypal/change-plan/success', canActivate: [TeacherGuard], data: { paypalChangeResult: 'success' }, loadComponent: () =>
    import('./pages/paypal-manage/paypal-manage').then((m) => m.PayPalManageComponent) },
  { path: 'billing/paypal/change-plan/cancel', canActivate: [TeacherGuard], data: { paypalChangeResult: 'cancel' }, loadComponent: () =>
    import('./pages/paypal-manage/paypal-manage').then((m) => m.PayPalManageComponent) },
  {
    path: 'checkout/:planCode',
    canActivate: [TeacherGuard],
    loadComponent: () => import('./pages/checkout/checkout').then((m) => m.CheckoutComponent),
  },
  {
    path: '',
    redirectTo: '',
    pathMatch: 'full',
  },
  {
    path: '',
    loadChildren: () =>
      import('./pages/landing-page/landing-page.route').then((m) => m.LANDINGPAGE_ROUTE),
  },

  {
    path: '',
    loadChildren: () => import('./pages/auth/auth.routes').then((m) => m.AUTH_ROUTES),
  },

  {
    path: '',
    loadChildren: () => import('./pages/students/student.routes').then((m) => m.STUDENT_ROUTE),
  },

  {
    path: '',
    loadChildren: () => import('./pages/teachers/teacher.routes').then((m) => m.TEACHER_ROUTE),
  },

  {
    path: 'flashcards',
    loadChildren: () =>
      import('./pages/flashcards/flashcard.routes').then((m) => m.FLASHCARD_ROUTES),
  },

  /** Worksheet creation and management pages (teacher only, guarded in WORKSHEET_ROUTES) */
  {
    path: 'worksheets',
    loadChildren: () =>
      import('./pages/worksheets/worksheet.routes').then((m) => m.WORKSHEET_ROUTES),
  },

  /** Public shared flashcard player (no auth guard) */
  {
    path: 'shared/flashcards/:shareToken',
    loadComponent: () =>
      import('./pages/students/shared-flashcard-player/shared-flashcard-player').then(
        (m) => m.SharedFlashcardPlayer
      ),
  },

  // Any other address: a not-found page at that address (it used to send everyone to sign in).
  { path: '**', loadComponent: () => import('./pages/not-found/not-found').then((m) => m.NotFoundPage) },
];
