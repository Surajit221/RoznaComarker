import { NAME_NOT_PROVIDED, studentIdentity } from './student-identity';

describe('studentIdentity (the name and email lines between Previous and Next, essay and speaking pages)', () => {
  it('the server\'s name, for every kind of submission', () => {
    expect(studentIdentity({ guest: false, serverName: 'Ana Lima', email: 'ana@example.com' })).toEqual({ name: 'Ana Lima', named: true, email: null });
    expect(studentIdentity({ guest: true, serverName: 'Gia Guest', email: 'gia@example.com' })).toEqual({ name: 'Gia Guest', named: true, email: 'gia@example.com' });
  });
  it('the server\'s name wins over the older fields', () => {
    expect(studentIdentity({ guest: true, serverName: 'New Name', storedName: 'Old Name', email: null }).name).toBe('New Name');
  });
  it('no name stored: "Name not provided"; a registered student\'s email moves to its own line, a guest\'s stays where it is', () => {
    expect(studentIdentity({ guest: false, serverName: null, storedName: 'Stray', email: 'ana@example.com' })).toEqual({ name: NAME_NOT_PROVIDED, named: false, email: 'ana@example.com' });
    expect(studentIdentity({ guest: true, serverName: null, email: 'gia.lee@example.com' })).toEqual({ name: NAME_NOT_PROVIDED, named: false, email: 'gia.lee@example.com' });
    expect(NAME_NOT_PROVIDED).toBe('Name not provided');
  });
  it('a server without the field yet: the stored name, never an email address', () => {
    expect(studentIdentity({ guest: false, serverName: undefined, storedName: '  Ana Lima ', email: 'ana@example.com' })).toEqual({ name: 'Ana Lima', named: true, email: null });
    for (const storedName of ['ana@example.com', '   ', '', null, undefined]) {
      expect(studentIdentity({ guest: false, serverName: undefined, storedName, email: 'ana@example.com' })).toEqual({ name: NAME_NOT_PROVIDED, named: false, email: 'ana@example.com' });
    }
  });
  it('no email known: no email line for a registered student', () => {
    expect(studentIdentity({ guest: false, serverName: null, email: undefined }).email).toBeNull();
    expect(studentIdentity({ guest: false, serverName: null, email: '' }).email).toBeNull();
  });
});
