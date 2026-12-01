export const NAME_NOT_PROVIDED = 'Name not provided';

export interface StudentIdentity {
  /** The name line: the student's name, or "Name not provided". Never an email address, and never made from one. */
  name: string;
  named: boolean;
  /** The email line, or null for none: a guest's address always; a registered student's only when there is no name to show. */
  email: string | null;
}

/**
 * The name and email lines of the teacher's bar between Previous and Next, for the essay and the speaking page.
 * serverName: `teacherStudentName` (null when none is stored). undefined means the server does not send it yet (the frontend was released
 * first): then the name the page already had (storedName) is used, unless it is an email address.
 */
export function studentIdentity({ guest, serverName, storedName, email }:
  { guest: boolean; serverName: string | null | undefined; storedName?: string | null; email: string | null | undefined }): StudentIdentity {
  const stored = (storedName ?? '').trim();
  const name = serverName === undefined ? (stored.includes('@') ? '' : stored) : (serverName ?? '').trim();
  return { name: name || NAME_NOT_PROVIDED, named: Boolean(name), email: guest || !name ? email || null : null };
}
