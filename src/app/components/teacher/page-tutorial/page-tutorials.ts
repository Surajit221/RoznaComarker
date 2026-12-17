import { ActivatedRouteSnapshot } from '@angular/router';

/**
 * The client's tutorials: self-contained HTML players in public/tutorials, kept byte for byte as supplied. The .html.txt name is on purpose:
 * `serve` redirects *.html to the app's own page, and stamp-release.cjs writes the release id into every .html file of a build.
 */
export interface PageTutorial {
  title: string;
  file: string;
  /** Of the file as supplied. Its start is the ?v= in the address, so a changed file is never taken from a cache. */
  sha256: string;
  /** false: the file is not in public/tutorials (not cleared for publication), so nothing offers it. */
  published: boolean;
}

export const TUTORIALS: Record<'createClass' | 'writingAssignment' | 'reviewWriting' | 'editCorrections', PageTutorial> = {
  createClass: { title: 'Create a class', file: 'rubrilo-create-class-tutorial.html.txt',
    sha256: '1027f5c03e5256150f73f4c5a22459d7550e342809fae80cf07dd5b10c857954', published: true },
  writingAssignment: { title: 'Add a writing assignment', file: 'rubrilo-writing-assignment-tutorial.html.txt',
    sha256: '2650951f56543a1611eb141be718a8b73bbd128c42ebb763de2904e614622938', published: true },
  reviewWriting: { title: 'Review a submission', file: 'rubrilo-review-writing-tutorial.html.txt',
    sha256: 'f3a49b472f62dd9f4bae6f4270464dc6cc008897a34eaf07383e824db4ee7a91', published: false },
  editCorrections: { title: 'Edit corrections', file: 'rubrilo-edit-corrections-tutorial.html.txt',
    sha256: '41a81aa8687c19128d86e5e585aa40f8613916589930479f19bb819a971d74b7', published: false },
};

/** By full route pattern, not by address: /detail/student-profile/... must not match /detail/:slug. */
export const ROUTE_TUTORIALS: Record<string, PageTutorial[]> = {
  'teacher/my-classes': [TUTORIALS.createClass],
  'teacher/my-classes/detail/:slug': [TUTORIALS.writingAssignment],
  'teacher/my-classes/detail/student-submissions/:studentId': [TUTORIALS.reviewWriting, TUTORIALS.editCorrections],
};

export function tutorialUrl(tutorial: PageTutorial): string {
  return `/tutorials/${tutorial.file}?v=${tutorial.sha256.slice(0, 12)}`;
}

/** The published tutorials of the page a (leaf) route shows. */
export function tutorialsFor(route: ActivatedRouteSnapshot): PageTutorial[] {
  const pattern = route.pathFromRoot.map(part => part.routeConfig?.path).filter(Boolean).join('/');
  return (ROUTE_TUTORIALS[pattern] ?? []).filter(tutorial => tutorial.published);
}

export function sameTutorials(a: PageTutorial[], b: PageTutorial[]): boolean {
  return a.length === b.length && a.every((tutorial, index) => tutorial === b[index]);
}
