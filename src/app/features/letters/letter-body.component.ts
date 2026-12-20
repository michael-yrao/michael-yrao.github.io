import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';

import { MarkupBlock, blocksOf } from '../../shared/markup/blocks';

/** Who wrote a letter that may be quoted, and in which ink: a quote keeps its writer's hand. */
export interface QuoteSource { name: string; color: string }

/** A letter body rendered from its markup: text nodes only, quotes captioned with a link to the letter they cite. */
@Component({
  selector: 'app-letter-body',
  imports: [NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./letter-body.component.scss'],
  template: `
    <ng-template #spansTpl let-spans>
      @for (span of spans; track $index) {
        @if (span.isBold) {
          <strong>{{ span.text }}</strong>
        } @else if (span.isItalic) {
          <em>{{ span.text }}</em>
        } @else {
          <ng-container>{{ span.text }}</ng-container>
        }
      }
    </ng-template>
    @for (block of blocks(); track $index) {
      @switch (block.kind) {
        @case ('heading') {
          <h2 class="body__heading"><ng-container *ngTemplateOutlet="spansTpl; context: { $implicit: block.spans }" /></h2>
        }
        @case ('list') {
          <ul class="body__list">
            @for (item of block.items; track $index) {
              <li><ng-container *ngTemplateOutlet="spansTpl; context: { $implicit: item }" /></li>
            }
          </ul>
        }
        @case ('quote') {
          <figure class="body__quote" [style.--quote-ink]="block.source === null ? null : sources().get(block.source)?.color">
            <blockquote>
              @for (line of block.lines; track $index) {
                <p><ng-container *ngTemplateOutlet="spansTpl; context: { $implicit: line }" /></p>
              }
            </blockquote>
            @if (block.source !== null) {
              <figcaption>
                <a [routerLink]="['/letter', person(), block.source]">{{ captionOf(block.source) }}</a>
              </figcaption>
            }
          </figure>
        }
        @default {
          <p class="body__text"><ng-container *ngTemplateOutlet="spansTpl; context: { $implicit: paragraphSpans(block) }" /></p>
        }
      }
    }
  `,
})
export class LetterBodyComponent {
  readonly body = input.required<string>();
  /** The other person's handle: quote captions link into this pair's letters. */
  readonly person = input.required<string>();
  /** The pair's sent letters by number, for the caption and ink of each quote. */
  readonly sources = input<ReadonlyMap<number, QuoteSource>>(new Map());

  readonly blocks = computed(() => blocksOf(this.body(), { quotes: true }));

  captionOf(number: number): string {
    const source = this.sources().get(number);
    return source === undefined ? `from letter ${number}` : `${source.name} wrote, in letter ${number}`;
  }

  paragraphSpans(block: MarkupBlock) {
    return block.kind === 'paragraph' ? block.spans : [];
  }
}
