import { Injectable, inject, signal } from '@angular/core';
import { RubricApiService, type SavedRubric } from '../api/rubric-api.service';
import { decodeBackendJwt, readUsableBackendJwt } from '../auth/backend-token.util';

/** The signed-in user's id, or null. */
const signedInUser = (): string | null => decodeBackendJwt(readUsableBackendJwt())?.sub ?? null;

@Injectable({ providedIn: 'root' })
export class RubricLibraryStateService {
  private readonly api = inject(RubricApiService);
  readonly rubrics = signal<SavedRubric[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly pendingForAssignment = signal<SavedRubric | null>(null);
  /** Who chose it: signing out does not reload the app, so another teacher may sign in with this state still here. */
  private chosenBy: string | null = null;

  async load(search = ''): Promise<void> {
    this.loading.set(true); this.error.set('');
    try { this.rubrics.set(await this.api.listSavedRubrics(search)); }
    catch (error: any) { this.error.set(error?.error?.message || 'Unable to load saved rubrics.'); }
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
