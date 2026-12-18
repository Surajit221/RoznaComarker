import { Routes } from '@angular/router';
import { LandingPageLayout } from '../../layouts/landing-page-layout/landing-page-layout';
import { LandingPage } from './landing-page';

// The Terms of Use and Privacy Policy: their own design (bar, contents, footer), outside the landing layout, each loaded only when
// opened. /terms and /privacy, and the older /term-and-condition and /privacy-policy, show the same pages (no redirect: links and
// bookmarks keep working, with their #section). TncPpLayout, which used to frame them, is no longer used by any route.
const termsPage = () => import('./tnc-page/tnc-page').then((m) => m.TncPage);
const privacyPage = () => import('./pp-page/pp-page').then((m) => m.PpPage);

export const LANDINGPAGE_ROUTE: Routes = [
  {
    path: '',
    component: LandingPageLayout,
    children: [
      { path: '', component: LandingPage },
      {
        path: 'pricing',
        loadComponent: () => import('../pricing/pricing').then((m) => m.PricingComponent),
      },
    ],
  },
  { path: 'terms', loadComponent: termsPage },
  { path: 'term-and-condition', loadComponent: termsPage },
  { path: 'privacy', loadComponent: privacyPage },
  { path: 'privacy-policy', loadComponent: privacyPage },
];
