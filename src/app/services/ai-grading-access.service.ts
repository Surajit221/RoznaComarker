import { Injectable, inject } from '@angular/core';
import { AssignmentApiService } from '../api/assignment-api.service';

/**
 * Whether this teacher may change AI grading settings (Pro plan, GET /api/assignments/ai-grading/access). Read each time a form opens, so
 * an upgrade shows at once. Rejects when the plan could not be read; the server still checks every change on save.
 */
@Injectable({ providedIn: 'root' })
export class AiGradingAccessService {
  private readonly api = inject(AssignmentApiService);

  async canCustomize(): Promise<boolean> {
    return (await this.api.getAiGradingAccess()).canCustomize;
  }
}
