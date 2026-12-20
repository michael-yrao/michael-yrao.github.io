import { UrlSegment } from '@angular/router';

import { letterThreadMatcher } from './letter-thread-matcher';

const segments = (...paths: string[]): UrlSegment[] => paths.map((path) => new UrlSegment(path, {}));

describe('letterThreadMatcher', () => {
  it('matches a thread and a letter by its name', () => {
    expect(letterThreadMatcher(segments('letter', 'alice'))?.posParams?.['person']?.path).toBe('alice');
    const letter = letterThreadMatcher(segments('letter', 'alice', 'the-lake-in-march'));
    expect(letter?.posParams?.['name']?.path).toBe('the-lake-in-march');
    expect(letterThreadMatcher(segments('letter', 'alice', 'café'))?.posParams?.['name']?.path).toBe('café');
  });

  it('leaves invites, bad handles, empty names and deeper paths to other routes', () => {
    expect(letterThreadMatcher(segments('letter', 'invite'))).toBeNull();
    expect(letterThreadMatcher(segments('letter', 'Alice'))).toBeNull();
    expect(letterThreadMatcher(segments('letter', 'alice', ' '))).toBeNull();
    expect(letterThreadMatcher(segments('letter', 'alice', 'a', 'x'))).toBeNull();
    expect(letterThreadMatcher(segments('diary', 'alice'))).toBeNull();
  });
});
