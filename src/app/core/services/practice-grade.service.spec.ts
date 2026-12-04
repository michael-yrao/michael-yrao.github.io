import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { AuthService } from '../auth/auth.service';
import { WORKER_API_URL } from '../data/site-links';
import { Grade, GradeRequest, PracticeGradeService } from './practice-grade.service';

const TOKEN = 'ghu_secret';
const URL = `${WORKER_API_URL}practice/grade`;
const COMPLEXITY = { time: 'O(n)', space: 'O(1)', whyTime: 'one pass', whySpace: 'two counters' };
const REQUEST: GradeRequest = {
  code: 'class Solution: pass',
  entry: 'solve',
  stated: COMPLEXITY,
  reference: COMPLEXITY,
  analyzer: { time: 'O(n)', space: null },
  pool: ['O(1)', 'O(n)'],
};
const GRADE: Grade = {
  time: { bound: 'O(n)', notes: [{ line: 3, endLine: 5, text: 'the loop is linear' }] },
  space: { bound: null, notes: [] },
};

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

function setup(): { service: PracticeGradeService; httpMock: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: { getToken: () => Promise.resolve(TOKEN) } },
    ],
  });
  return { service: TestBed.inject(PracticeGradeService), httpMock: TestBed.inject(HttpTestingController) };
}

describe('PracticeGradeService', () => {
  it('posts the request body with the bearer token and returns the grade', async () => {
    const { service, httpMock } = setup();

    const grading = service.grade(REQUEST);
    await tick();
    const req = httpMock.expectOne(URL);
    req.flush(GRADE);

    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(req.request.body).toEqual(REQUEST);
    expect(await grading).toEqual(GRADE);
  });

  it.each([
    { name: 'pro-required', status: 403 },
    { name: 'not-configured', status: 503 },
    { name: 'grader-unavailable', status: 502 },
  ])('a $name reply ($status) is a failure value', async ({ status }) => {
    const { service, httpMock } = setup();

    const grading = service.grade(REQUEST);
    await tick();
    httpMock.expectOne(URL).flush({ error: 'no' }, { status, statusText: 'refused' });

    expect(await grading).toBeNull();
  });
});
