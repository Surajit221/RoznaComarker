import { Injectable, inject, signal } from '@angular/core';
import { RubricApiService, type SavedRubric } from '../api/rubric-api.service';
import { backendAccountId } from '../auth/backend-token.util';
import { AccountScope } from '../core/account-scope/account-scope';

/** The signed-in user's id, or null. */
const signedInUser = (): string | null => backendAccountId();

@Injectable({ providedIn: 'root' })
export class RubricLibraryStateService {
  private readonly api = inject(RubricApiService);
  readonly rubrics = signal<SavedRubric[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly pendingForAssignment = signal<SavedRubric | null>(null);
  /** Who chose it: signing out does not reload the app, so another teacher may sign in with this state still here. */
  private chosenBy: string | null = null;

  constructor() { inject(AccountScope).onReset(() => this.reset()); }

  /** Another account signed in (or none): no saved rubrics or pending choice of the previous one. */
  reset(): void {
    this.rubrics.set([]); this.loading.set(false); this.error.set('');
    this.pendingForAssignment.set(null); this.chosenBy = null;
  }

  async load(search = ''): Promise<void> {
    this.loading.set(true); this.error.set('');
    const account = signedInUser(); // an answer that arrives after the account changed is dropped
    try {
      const rubrics = await this.api.listSavedRubrics(search);
      if (signedInUser() === account) this.rubrics.set(rubrics);
    }
    catch (error: any) { if (signedInUser() === account) this.error.set(error?.error?.message || 'Unable to load saved rubrics.'); }
    finally { this.loading.set(false); }
  }

  upsert(rubric: SavedRubric): void {
    this.rubrics.update((items) => [rubric, ...items.filter((item) => item._id !== rubric._id)]);
  }

  remove(id: string): void { this.rubrics.update((items) => items.filter((item) => item._id !== id)); }
  useForNextAssignment(rubric: SavedRubric): void { this.chosenBy = signedInUser(); this.pendingForAssignment.set(rubric); }
  /** The rubric waiting for the next assignment, only for the teacher who chose it. */
  chosenForAssignment(): SavedRubric | null {
    return this.chosenBy && this.chosenBy === signedInUser() ? this.pendingForAssignment() : null;
  }
  consumeForAssignment(): SavedRubric | null {
    const rubric = this.chosenForAssignment();
    this.pendingForAssignment.set(null);
    return rubric;
  }
}
