import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { LetterInk } from './letters-contract';
import { INKS, Ink, inkNamed } from './letters-view';

let pickers = 0;

/**
 * A row of ink blots to choose a pen from, with a line written in the one chosen. Choosing emits at
 * once; the parent keeps it (the Worker on the home page, until the passkey is saved on an invite).
 */
@Component({
  selector: 'app-ink-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./letter-ink-picker.component.scss'],
  template: `
    <fieldset class="inks" [disabled]="disabled()">
      <legend class="inks__legend">{{ legend() }}</legend>
      <div class="inks__row">
        @for (ink of inks; track ink.name) {
          <label class="inks__choice" [style.--blot]="ink.color">
            <input
              type="radio"
              [name]="group"
              [value]="ink.name"
              [checked]="ink.name === shown().name"
              (change)="chosen.emit(ink.name)"
            />
            <span class="inks__blot" aria-hidden="true"></span>
            <span class="inks__label">{{ ink.label }}</span>
          </label>
        }
      </div>
      <p class="inks__sample" [style.color]="shown().color" aria-hidden="true">{{ sample() }}</p>
    </fieldset>
  `,
})
export class LetterInkPickerComponent {
  /** The ink chosen so far; null shows `fallback`, the one picked for someone who hasn't chosen. */
  readonly value = input<LetterInk | null>(null);
  readonly fallback = input<Ink>(INKS[0]);
  readonly legend = input('Your ink');
  /** A line in the writer's hand, so the colour is seen as writing and not as a swatch. */
  readonly sample = input('Yours, always');
  readonly disabled = input(false);
  readonly chosen = output<LetterInk>();

  readonly inks = INKS;
  readonly group = `ink-${++pickers}`;
  readonly shown = computed(() => {
    const value = this.value();
    return value === null ? this.fallback() : inkNamed(value);
  });
}
