import { UrlSegment } from '@angular/router';

import { letterThreadMatcher } from './letter-thread-matcher';

const segments = (...paths: string[]): UrlSegment[] => paths.map((path) => new UrlSegment(path, {}));

describe('letterThreadMatcher', () => {
  it('matches a thread and a numbered letter', () => {
    expect(letterThreadMatcher(segments('letter', 'alice'))?.posParams?.['person']?.path).toBe('alice');
    const letter = letterThreadMatcher(segments('letter', 'alice', '12'));
    expect(letter?.posParams?.['number']?.path).toBe('12');
  });

  it('leaves invites, bad handles, bad numbers and deeper paths to other routes', () => {
    expect(letterThreadMatcher(segments('letter', 'invite'))).toBeNull();
    expect(letterThreadMatcher(segments('letter', 'Alice'))).toBeNull();
    expect(letterThreadMatcher(segments('letter', 'alice', '0'))).toBeNull();
    expect(letterThreadMatcher(segments('letter', 'alice', '1', 'x'))).toBeNull();
    expect(letterThreadMatcher(segments('diary', 'alice'))).toBeNull();
  });
});
