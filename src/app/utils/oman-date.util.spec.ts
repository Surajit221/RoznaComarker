import { formatLastOmanDay, formatOmanDay } from './oman-date.util';

describe('Oman plan dates', () => {
  it('shows the Oman day, whatever the time zone of the browser', () => {
    expect(formatOmanDay('2028-01-28T20:00:00.000Z')).toBe('Jan 29, 2028');
    expect(formatOmanDay('2028-01-28T19:59:59.999Z')).toBe('Jan 28, 2028');
  });
  it('shows a period end as its last day, also for older terms that end during the day', () => {
    expect(formatLastOmanDay('2028-01-28T20:00:00.000Z')).toBe('Jan 28, 2028');
    expect(formatLastOmanDay('2028-02-29T20:00:00.000Z')).toBe('Feb 29, 2028');
    expect(formatLastOmanDay('2028-01-28T06:00:00.000Z')).toBe('Jan 28, 2028');
  });
  it('says when there is no usable date', () => {
    for (const value of [null, undefined, '', 'not a date']) { expect(formatOmanDay(value)).toBe('Not available'); expect(formatLastOmanDay(value)).toBe('Not available'); }
  });
});
