import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Meta } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';

import { LettersSessionService } from './letters-session.service';

const ROBOTS_META = { name: 'robots', content: 'noindex, nofollow' };

/**
 * The frame every letters page sits in: the desk, its fonts and colours, and a quiet bar with who is
 * signed in. The site's own bar and footer are hidden on these pages, so this is the whole world.
 */
@Component({
  selector: 'app-letters-desk',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./letters-desk.component.scss'],
  template: `
    <header class="bar">
      <a class="bar__mark" routerLink="/letter">Letters</a>
      @if (letters.me(); as me) {
        <span class="bar__me">{{ me.displayName }}</span>
        <button class="bar__out" type="button" (click)="signOut()">Sign out</button>
      }
    </header>
    <div class="desk">
      <ng-content />
    </div>
  `,
})
export class LettersDeskComponent implements OnInit {
  readonly letters = inject(LettersSessionService);
  private readonly router = inject(Router);
  private readonly meta = inject(Meta);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  ngOnInit(): void {
    const robots = this.meta.addTag(ROBOTS_META);
    // The page behind the desk (overscroll, the strip under a short page) takes the desk's colour.
    const root = this.document.documentElement;
    const previous = root.style.backgroundColor;
    const desk = getComputedStyle(this.host.nativeElement).backgroundColor;
    if (desk !== '') root.style.backgroundColor = desk;
    this.destroyRef.onDestroy(() => {
      if (robots) this.meta.removeTagElement(robots);
      root.style.backgroundColor = previous;
    });
  }

  async signOut(): Promise<void> {
    await this.letters.signOut();
    void this.router.navigate(['/letter']);
  }
}
