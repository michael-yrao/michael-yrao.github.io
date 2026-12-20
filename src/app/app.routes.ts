import { Routes } from '@angular/router';

import { progressMatch } from './core/auth/progress-match';
import { interviewSolutionGuard } from './features/interview/session/interview-solution.guard';
import { letterThreadMatcher } from './features/letters/letter-thread-matcher';
import { practiceLeaveGuard } from './features/practice/practice-page/practice-leave.guard';
import { problemTitleResolver, solutionTitleResolver } from './problem-title.resolver';

export const routes: Routes = [
  {
    // Two '' routes split on progressMatch: the board for a signed-in viewer (or a ?repo= link),
    // the landing page otherwise. This is the only route that loads PROGRESS_ROUTES —
    // '/progress' below redirects here instead of loading the same chunk a second time.
    path: '',
    title: 'Progress',
    canMatch: [progressMatch],
    loadChildren: () =>
      import('./features/progress/progress.routes').then((m) => m.PROGRESS_ROUTES),
  },
  {
    path: '',
    loadComponent: () =>
      import('./features/landing/landing-page.component').then((m) => m.LandingPageComponent),
  },
  {
    path: 'auth/callback',
    loadComponent: () =>
      import('./core/auth/auth-callback.component').then((m) => m.AuthCallbackComponent),
  },
  {
    path: 'library',
    redirectTo: 'cheat-sheet',
  },
  {
    path: 'explore',
    redirectTo: 'cheat-sheet',
  },
  {
    path: 'learn',
    pathMatch: 'full',
    redirectTo: 'cheat-sheet',
  },
  {
    path: 'learn/:technique',
    redirectTo: 'cheat-sheet/:technique',
  },
  {
    path: 'coach',
    title: 'Coach',
    loadComponent: () =>
      import('./features/coach/coach-page.component').then((m) => m.CoachPageComponent),
  },
  {
    path: 'about',
    title: 'About',
    loadComponent: () =>
      import('./features/about/about-page.component').then((m) => m.AboutPageComponent),
  },
  {
    path: 'algorithms',
    title: 'Algorithms',
    loadChildren: () =>
      import('./features/algorithms/algorithms.routes').then((m) => m.ALGORITHMS_ROUTES),
  },
  {
    path: 'games',
    title: 'Games',
    loadChildren: () =>
      import('./features/games/games.routes').then((m) => m.GAMES_ROUTES),
  },
  {
    path: 'quiz',
    title: 'Quiz',
    loadChildren: () =>
      import('./features/quiz/quiz.routes').then((m) => m.QUIZ_ROUTES),
  },
  {
    path: 'cheat-sheet',
    title: 'Cheat sheet',
    loadChildren: () =>
      import('./features/learn/learn.routes').then((m) => m.LEARN_ROUTES),
  },
  {
    path: 'interview',
    title: 'Interview',
    loadComponent: () =>
      import('./features/interview/interview-page/interview-page.component').then(
        (m) => m.InterviewPageComponent,
      ),
  },
  {
    path: 'interview/prepare',
    title: 'Interview',
    loadComponent: () =>
      import('./features/interview/interview-prepare/interview-prepare.component').then(
        (m) => m.InterviewPrepareComponent,
      ),
  },
  {
    path: 'interview/try/:id',
    title: 'Interview',
    loadComponent: () =>
      import('./features/interview/interview-try/interview-try.component').then(
        (m) => m.InterviewTryComponent,
      ),
  },
  {
    path: 'interview/debrief/:id',
    title: 'Interview',
    loadComponent: () =>
      import('./features/interview/interview-debrief/interview-debrief.component').then(
        (m) => m.InterviewDebriefComponent,
      ),
  },
  {
    path: 'practice',
    title: 'All Problems',
    loadComponent: () =>
      import('./features/practice/practice-list/practice-list.component').then(
        (m) => m.PracticeListComponent,
      ),
  },
  {
    // Old custom-interview links (?host=, ?join=) still land: a string redirectTo keeps query params.
    path: 'practice/custom',
    redirectTo: 'interview',
  },
  {
    path: 'practice/:number',
    title: problemTitleResolver,
    canDeactivate: [practiceLeaveGuard],
    loadComponent: () =>
      import('./features/practice/practice-page/practice-page.component').then(
        (m) => m.PracticePageComponent,
      ),
  },
  {
    path: 'practice/:number/solution',
    title: solutionTitleResolver,
    canActivate: [interviewSolutionGuard],
    loadComponent: () =>
      import('./features/practice/solution-page/solution-page.component').then(
        (m) => m.SolutionPageComponent,
      ),
  },
  {
    // '/progress' is the same page as '/', kept only for old links: redirect
    // rather than loading PROGRESS_ROUTES a second time. A string redirectTo
    // keeps query params (?repo=); see app.routes.spec.ts.
    path: 'progress',
    pathMatch: 'full',
    redirectTo: '',
  },
  {
    path: 'start',
    title: 'Start',
    loadComponent: () =>
      import('./features/onboarding/start-page.component').then((m) => m.StartPageComponent),
  },
  {
    path: 'signin',
    redirectTo: '',
  },
  {
    path: 'yao',
    redirectTo: 'diary',
    pathMatch: 'full',
  },
  {
    path: 'diary',
    title: 'Diary',
    loadComponent: () =>
      import('./features/diary/diary-page.component').then((m) => m.DiaryPageComponent),
  },
  {
    path: 'letter',
    title: 'Letters',
    pathMatch: 'full',
    loadComponent: () =>
      import('./features/letters/letters-home.component').then((m) => m.LettersHomeComponent),
  },
  {
    path: 'letters',
    redirectTo: 'letter',
    pathMatch: 'full',
  },
  {
    path: 'letter/invite/:token',
    title: 'Letters',
    loadComponent: () =>
      import('./features/letters/letter-invite.component').then((m) => m.LetterInviteComponent),
  },
  {
    // `letter/:person` and `letter/:person/:number` as one route, so an open draft survives page turns.
    matcher: letterThreadMatcher,
    title: 'Letters',
    loadComponent: () =>
      import('./features/letters/letter-thread.component').then((m) => m.LetterThreadComponent),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
