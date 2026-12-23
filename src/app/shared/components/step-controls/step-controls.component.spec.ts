import { TestBed } from '@angular/core/testing';
import { StepControlsComponent } from './step-controls.component';

const TOTAL_STEPS = 12;
const MIDDLE_STEP = 5;

describe('StepControlsComponent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ imports: [StepControlsComponent] });
  });

  afterEach(() => vi.useRealTimers());

  const cases = [
    { name: 'scrubbing to the first step pauses and emits index 0', value: '1', expected: 0 },
    { name: 'scrubbing to the last step pauses and emits the last index', value: '12', expected: 11 },
  ];

  it.each(cases)('$name', ({ value, expected }) => {
    const fixture = TestBed.createComponent(StepControlsComponent);
    fixture.componentRef.setInput('totalSteps', TOTAL_STEPS);
    fixture.componentRef.setInput('currentStep', MIDDLE_STEP);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const emitted: number[] = [];
    component.stepChange.subscribe((step) => emitted.push(step));

    component.play();
    const slider: HTMLInputElement = fixture.nativeElement.querySelector('.controls__scrub');
    slider.value = value;
    slider.dispatchEvent(new Event('input'));

    expect(emitted.at(-1)).toBe(expected);
    expect(component.isPlaying()).toBe(false);
  });
});
