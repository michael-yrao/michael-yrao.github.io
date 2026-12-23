import { ComponentFixture, TestBed } from '@angular/core/testing';

import type { RatingProposal } from '../../../core/practice/propose-rating';
import { CompleteRepPanelComponent, CompletedRep, GradeOutcome, LegendItem, ReferenceBounds, RepChoices } from './complete-rep-panel.component';

const WRONG_RUNS_PROPOSAL: RatingProposal = { rating: 'shaky', rule: { fact: 'wrongRuns', min: 2, rating: 'shaky' }, count: 3 };

const POOL = ['O(1)', 'O(n)', 'O(n log n)'];
const CHOICES = { time: POOL, space: POOL };
const REFERENCE: ReferenceBounds = { time: 'O(n)', space: 'O(1)', whyTime: 'one pass', whySpace: 'two counters' };
const WHY = '  one pass  ';

function render(
  reference: ReferenceBounds | null,
  choices: RepChoices = CHOICES,
  legend: readonly LegendItem[] = [],
  proposal: RatingProposal | null = null,
): {
  fixture: ComponentFixture<CompleteRepPanelComponent>;
  root: HTMLElement;
  emitted: CompletedRep[];
} {
  const fixture = TestBed.createComponent(CompleteRepPanelComponent);
  fixture.componentRef.setInput('choices', choices);
  fixture.componentRef.setInput('legend', legend);
  fixture.componentRef.setInput('reference', reference);
  fixture.componentRef.setInput('proposal', proposal);
  const emitted: CompletedRep[] = [];
  fixture.componentInstance.saved.subscribe((rep) => emitted.push(rep));
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement, emitted };
}

function buttonByText(root: HTMLElement, text: string): HTMLButtonElement {
  return Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)!;
}

function chip(root: HTMLElement, rowIndex: number, label: string): HTMLButtonElement {
  const row = root.querySelectorAll('.rep__row')[rowIndex];
  return Array.from(row.querySelectorAll('.rep__chip')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
}

function type(fixture: ComponentFixture<unknown>, rowIndex: number, text: string): void {
  const input = fixture.nativeElement.querySelectorAll('.rep__why-input')[rowIndex] as HTMLTextAreaElement;
  input.value = text;
  input.dispatchEvent(new Event('input'));
}

function fill(fixture: ComponentFixture<unknown>, time: string | null, space: string | null, whys: [string, string]): void {
  const root: HTMLElement = fixture.nativeElement;
  if (time !== null) chip(root, 0, time).click();
  if (space !== null) chip(root, 1, space).click();
  type(fixture, 0, whys[0]);
  type(fixture, 1, whys[1]);
  fixture.detectChanges();
}

describe('CompleteRepPanelComponent', () => {
  it.each([
    { name: 'Close button click', fire: (root: HTMLElement) => (root.querySelector('.rep__close') as HTMLButtonElement).click() },
    {
      name: 'Escape keydown on the .rep section',
      fire: (root: HTMLElement) =>
        root.querySelector('.rep')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    },
  ])('$name emits closed once', ({ fire }) => {
    const { fixture, root } = render(REFERENCE);
    const closedSpy = vi.fn();
    fixture.componentInstance.closed.subscribe(closedSpy);

    fire(root);

    expect(closedSpy).toHaveBeenCalledTimes(1);
  });

  it('each row offers its own choices', () => {
    const { root } = render(REFERENCE, { time: ['O(n)', 'O(n²)'], space: ['O(1)'] });

    const labelsOf = (row: Element): (string | undefined)[] =>
      Array.from(row.querySelectorAll('.rep__chip')).map((c) => c.textContent?.trim());
    expect(Array.from(root.querySelectorAll('.rep__row')).map(labelsOf)).toEqual([['O(n)', 'O(n²)'], ['O(1)']]);
  });

  it.each([
    { name: 'two variables', legend: [{ symbol: 'n', meaning: 'length of nums' }, { symbol: 'k', meaning: 'window size' }], items: ['n length of nums', 'k window size'], hasList: true },
    { name: 'no variables', legend: [], items: [], hasList: false },
  ])('legend, $name', ({ legend, items, hasList }) => {
    const { root } = render(REFERENCE, CHOICES, legend);

    expect(root.querySelector('.rep__legend') !== null).toBe(hasList);
    expect(
      Array.from(root.querySelectorAll('.rep__legend-item')).map(
        (i) => `${i.querySelector('dt')?.textContent} ${i.querySelector('dd')?.textContent}`,
      ),
    ).toEqual(items);
  });

  it.each([
    { name: 'nothing set', time: null, space: null, whys: ['', ''] as [string, string], isEnabled: false },
    { name: 'a blank why', time: 'O(n)', space: 'O(1)', whys: ['x', '   '] as [string, string], isEnabled: false },
    { name: 'a chip missing', time: 'O(n)', space: null, whys: ['x', 'y'] as [string, string], isEnabled: false },
    { name: 'both chips and both whys', time: 'O(n)', space: 'O(1)', whys: ['x', 'y'] as [string, string], isEnabled: true },
  ])('Check with $name: enabled is $isEnabled', ({ time, space, whys, isEnabled }) => {
    const { fixture, root } = render(REFERENCE);

    fill(fixture, time, space, whys);

    expect(buttonByText(root, 'Check').disabled).toBe(!isEnabled);
  });

  it.each([
    {
      name: 'both match',
      reference: REFERENCE,
      picks: ['O(n)', 'O(1)'],
      marks: ['check', 'check'],
      refWhys: ['one pass', 'two counters'],
      hasKey: false,
    },
    {
      name: 'time misses',
      reference: REFERENCE,
      picks: ['O(n log n)', 'O(1)'],
      marks: ['x O(n)', 'check'],
      refWhys: ['one pass', 'two counters'],
      hasKey: false,
    },
    { name: 'no reference', reference: null, picks: ['O(n)', 'O(1)'], marks: [], refWhys: [], hasKey: true },
  ])('reveal, $name', ({ reference, picks, marks, refWhys, hasKey }) => {
    const { fixture, root } = render(reference);
    fill(fixture, picks[0], picks[1], ['x', 'y']);

    buttonByText(root, 'Check').click();
    fixture.detectChanges();

    const text = (selector: string): string[] =>
      Array.from(root.querySelectorAll(selector)).map((el) => el.textContent?.trim() ?? '');
    const iconAndText = Array.from(root.querySelectorAll('.rep__mark')).map((el) =>
      `${el.querySelector('app-icon svg')?.getAttribute('data-name') ?? ''} ${el.textContent?.trim() ?? ''}`.trim(),
    );
    expect(iconAndText).toEqual(marks);
    expect(text('.rep__ref-why')).toEqual(refWhys);
    expect(text('.rep__key')).toEqual(hasKey ? ['no reference bound'] : []);
  });

  const BOTH_BOUNDS: GradeOutcome = {
    status: 'ok',
    grade: { time: { bound: 'O(n)', notes: [] }, space: { bound: 'O(1)', notes: [] } },
  };
  const TIME_BOUND_ONLY: GradeOutcome = {
    status: 'ok',
    grade: { time: { bound: 'O(n log n)', notes: [] }, space: { bound: null, notes: [] } },
  };

  it.each<{
    name: string;
    grade: GradeOutcome | null;
    marks: string[];
    sources: string[];
    refWhys: string[];
    graded: { time: string; space: string } | undefined;
  }>([
    {
      name: 'Pro, a grader bound on both axes: graded against it, with the Claude icon',
      grade: BOTH_BOUNDS,
      marks: ['check', 'check'],
      sources: ['Graded by Claude', 'Graded by Claude'],
      refWhys: [],
      graded: { time: 'O(n)', space: 'O(1)' },
    },
    {
      name: 'Pro, a grader bound on time only: space stays on the reference',
      grade: TIME_BOUND_ONLY,
      marks: ['x O(n log n)', 'check'],
      sources: ['Graded by Claude', ''],
      refWhys: ['two counters'],
      graded: undefined,
    },
    {
      name: 'Pro, the grader failed: the reference grades, with the unavailable icon',
      grade: { status: 'failed' },
      marks: ['check', 'check'],
      sources: ['Grader unavailable', 'Grader unavailable'],
      refWhys: ['one pass', 'two counters'],
      graded: undefined,
    },
    {
      name: 'Free: the reference grades and no icon shows',
      grade: null,
      marks: ['check', 'check'],
      sources: ['', ''],
      refWhys: ['one pass', 'two counters'],
      graded: undefined,
    },
  ])('grader, $name', ({ grade, marks, sources, refWhys, graded }) => {
    const { fixture, root, emitted } = render(REFERENCE);
    fixture.componentRef.setInput('grade', grade);
    fill(fixture, 'O(n)', 'O(1)', ['x', 'y']);

    buttonByText(root, 'Check').click();
    fixture.detectChanges();
    root.querySelector<HTMLInputElement>('input[type="radio"]')!.click();
    fixture.detectChanges();
    buttonByText(root, 'Save rep').click();

    const markEls = Array.from(root.querySelectorAll('.rep__mark'));
    expect(markEls.map((el) => `${el.querySelector('app-icon svg')?.getAttribute('data-name') ?? ''} ${el.textContent?.trim() ?? ''}`.trim())).toEqual(marks);
    expect(markEls.map((el) => el.querySelector('.rep__source')?.getAttribute('title') ?? '')).toEqual(sources);
    expect(markEls.map((el) => el.querySelector('.rep__source')?.getAttribute('aria-label') ?? '')).toEqual(sources);
    expect(Array.from(root.querySelectorAll('.rep__ref-why')).map((el) => el.textContent?.trim())).toEqual(refWhys);
    expect(emitted[0].graded).toEqual(graded);
  });

  it.each([
    { name: '51 remaining', length: 1949, count: [] },
    { name: '50 remaining', length: 1950, count: ['50'] },
    { name: '0 remaining', length: 2000, count: ['0'] },
  ])('why count, $name', ({ length, count }) => {
    const { fixture, root } = render(REFERENCE);

    type(fixture, 0, 'x'.repeat(length));
    fixture.detectChanges();

    expect(Array.from(root.querySelectorAll('.rep__why-count')).map((el) => el.textContent?.trim())).toEqual(count);
  });

  it('keeps the rating buttons disabled until Check, and locks the chips after it', () => {
    const { fixture, root } = render(REFERENCE);
    const radios = (): HTMLInputElement[] => Array.from(root.querySelectorAll('input[type="radio"]'));
    fill(fixture, 'O(n)', 'O(1)', ['x', 'y']);

    expect(radios().map((r) => r.disabled)).toEqual([true, true, true]);
    expect(buttonByText(root, 'Save rep').disabled).toBe(true);

    buttonByText(root, 'Check').click();
    fixture.detectChanges();

    expect(radios().map((r) => r.disabled)).toEqual([false, false, false]);
    expect(radios().some((r) => r.checked)).toBe(false);
    expect(chip(root, 0, 'O(1)').disabled).toBe(true);
  });

  it('pre-selects the proposed rating and shows its deciding fact with the count', () => {
    const { fixture, root } = render(REFERENCE, CHOICES, [], WRONG_RUNS_PROPOSAL);
    fill(fixture, 'O(n)', 'O(1)', [WHY, 'two counters']);
    buttonByText(root, 'Check').click();
    fixture.detectChanges();

    const radios = Array.from(root.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    const fact = root.querySelector('.rep__fact');
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);
    expect(fact?.getAttribute('aria-label')).toBe('Wrong-answer runs');
    expect(fact?.getAttribute('title')).toBe('Wrong-answer runs');
    expect(fact?.textContent?.trim()).toBe('3');
    expect(fact?.closest('.rep__option')?.querySelector('input')).toBe(radios[1]);
  });

  it('pre-selects nothing without a proposal', () => {
    const { root } = render(REFERENCE);

    expect(Array.from(root.querySelectorAll('input[type="radio"]')).some((r) => (r as HTMLInputElement).checked)).toBe(false);
    expect(root.querySelector('.rep__fact')).toBeNull();
  });

  it.each([
    {
      name: 'set',
      nextReviews: { clean: '2027-01-06', shaky: '2026-12-30', blank: '2026-12-24' },
      times: [['2027-01-06', 'Jan 6'], ['2026-12-30', 'Dec 30'], ['2026-12-24', 'Dec 24']],
    },
    { name: 'null', nextReviews: null, times: [] },
  ])('next review dates, $name', ({ nextReviews, times }) => {
    const { fixture, root } = render(REFERENCE);

    fixture.componentRef.setInput('nextReviews', nextReviews);
    fixture.detectChanges();

    expect(
      Array.from(root.querySelectorAll('.rep__option time')).map((el) => [el.getAttribute('datetime'), el.textContent?.trim()]),
    ).toEqual(times);
  });

  it('saves the learner pick, not the proposal', () => {
    const { fixture, root, emitted } = render(REFERENCE, CHOICES, [], WRONG_RUNS_PROPOSAL);
    fill(fixture, 'O(n)', 'O(1)', [WHY, 'two counters']);
    buttonByText(root, 'Check').click();
    fixture.detectChanges();

    (root.querySelectorAll('input[type="radio"]')[2] as HTMLInputElement).click();
    fixture.detectChanges();
    buttonByText(root, 'Save rep').click();

    expect(emitted[0].rating).toBe('blank');
  });

  it('Save rep emits the rating and the bounds with the whys trimmed', () => {
    const { fixture, root, emitted } = render(REFERENCE);
    fill(fixture, 'O(n)', 'O(1)', [WHY, 'two counters']);
    buttonByText(root, 'Check').click();
    fixture.detectChanges();

    (root.querySelectorAll('input[type="radio"]')[1] as HTMLInputElement).click();
    fixture.detectChanges();
    buttonByText(root, 'Save rep').click();

    expect(emitted).toEqual([
      {
        rating: 'shaky',
        complexity: { time: 'O(n)', space: 'O(1)', whyTime: 'one pass', whySpace: 'two counters' },
      },
    ]);
  });
});
