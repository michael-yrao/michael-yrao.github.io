import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';

import { MarkupBlock, blocksOf } from '../../shared/markup/blocks';
import { letterSlug } from './letters-contract';

/**
 * A letter that may be quoted: who wrote it, in which ink (a quote keeps its writer's hand), how it
 * is called for this reader (its name, or "the letter from Lisbon, January 2") and its link.
 */
export interface QuoteSource { writer: string; color: string; words: string; isName: boolean; path: string }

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
          @let cited = sourceOf(block.source);
          <figure class="body__quote" [style.--quote-ink]="cited?.color ?? null">
            <blockquote>
              @for (line of block.lines; track $index) {
                <p><ng-container *ngTemplateOutlet="spansTpl; context: { $implicit: line }" /></p>
              }
            </blockquote>
            @if (cited !== null) {
              <figcaption>
                <a [routerLink]="['/letter', person(), cited.path]"
                  >{{ cited.writer }} wrote, in
                  @if (cited.isName) {
                    <cite>{{ cited.words }}</cite>
                  } @else {
                    {{ cited.words }}
                  }</a
                >
              </figcaption>
            } @else if (block.source !== null) {
              <figcaption>from <cite>{{ block.source }}</cite></figcaption>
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
  /** The pair's sent letters by `letterSlug` of their reference, for the caption, ink and link of each quote. */
  readonly sources = input<ReadonlyMap<string, QuoteSource>>(new Map());

  readonly blocks = computed(() => blocksOf(this.body(), { quotes: true }));

  /** The letter a quote cites, matched by reference: `[the lake!]` finds "The lake", `[Carol, lisbon, 2026-01-02]` her dateline. */
  sourceOf(name: string | null): QuoteSource | null {
    return name === null ? null : (this.sources().get(letterSlug(name)) ?? null);
  }

  paragraphSpans(block: MarkupBlock) {
    return block.kind === 'paragraph' ? block.spans : [];
  }
}
