import {
  Component, input, computed, effect, AfterViewInit, AfterViewChecked,
  ElementRef, ViewChild, ChangeDetectionStrategy,
} from '@angular/core';
import { DisplayRow } from '../../../core/showcase/display';
import { RowRange } from '../../../core/showcase/anchor-resolver';
import { highlightPythonLines } from '../../syntax/highlight-lines';

interface CodeLine {
  readonly html: string;
  readonly sourceLine: number | null;
  readonly isGap: boolean;
}

/** A note on a 1-based range of source lines; its text is drawn beside the first line. */
export interface CodeMark {
  readonly line: number;
  readonly endLine: number;
  readonly text: string;
}

const NO_MARKS: readonly string[] = [];
const GAP_MARKER = '⋯';
const ACTIVE_ROW_SELECTOR = '.code-line--active';

/** A plain code string, one row per line, 1-based source numbering — used by callers with a
 *  static snippet and no anchor-resolved source (e.g. the Big-O trainer, the cheat sheet). */
function rowsFromCode(code: string): DisplayRow[] {
  if (!code) return [];
  return code.split('\n').map((text, i) => ({ text, sourceLine: i + 1, kind: 'code' as const }));
}

function rangesEqual(a: RowRange | null, b: RowRange | null): boolean {
  if (a === null || b === null) return a === b;
  return a.start === b.start && a.end === b.end;
}

/**
 * Renders Python code through the shared Lezer highlighter (`shared/syntax`), parsing the whole
 * snippet once so multi-line strings keep their colour. Two ways to supply it: `rows` (content
 * anchored to real source lines, gap rows for skipped source, paired with `activeRange` — the
 * resolved active step) for the grounded solution panel, or a plain `code` string (no active
 * range) for a static snippet with no step-through, such as the Big-O trainer or the cheat sheet.
 * Row markup inside <pre> must stay whitespace-free between tags — Angular never trims
 * whitespace inside <pre>; each stray newline renders as a blank row (fixed 2026-09-23).
 */
@Component({
    selector: 'app-code-viewer',
    templateUrl: './code-viewer.component.html',
    styleUrls: ['./code-viewer.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class CodeViewerComponent implements AfterViewInit, AfterViewChecked {
  readonly code = input('');
  readonly rows = input<DisplayRow[] | undefined>(undefined);
  readonly activeRange = input<RowRange | null | undefined>(undefined);
  /** Notes drawn right-aligned beside the first line of each range; none draws nothing. */
  readonly marks = input<readonly CodeMark[]>([]);

  private readonly marksByLine = computed(() => {
    const byLine = new Map<number, readonly string[]>();
    for (const { line, text } of this.marks()) byLine.set(line, [...(byLine.get(line) ?? NO_MARKS), text]);
    return byLine;
  });

  @ViewChild('codeEl') codeEl!: ElementRef<HTMLElement>;

  readonly lines = computed<CodeLine[]>(() => {
    const displayRows = this.rows() ?? rowsFromCode(this.code());
    const text = displayRows.map((row) => (row.kind === 'gap' ? '' : row.text)).join('\n');
    const html = highlightPythonLines(text);
    return displayRows.map((row, i) =>
      row.kind === 'gap'
        ? { html: GAP_MARKER, sourceLine: null, isGap: true }
        : { html: html[i], sourceLine: row.sourceLine, isGap: false },
    );
  });
  private readonly effectiveRange = computed(() => this.activeRange() ?? null, { equal: rangesEqual });
  // Set when `effectiveRange` changes; consumed (and cleared) in ngAfterViewChecked, which
  // runs AFTER the template has re-rendered the new active row — the effect runs before that
  // render, so scrolling from there would always find the PREVIOUS step's row.
  private pendingScroll = false;

  constructor() {
    effect(() => {
      this.pendingScroll = this.effectiveRange() !== null;
    });
  }

  ngAfterViewInit(): void {
    this.scrollToActive();
  }

  ngAfterViewChecked(): void {
    if (!this.pendingScroll) return;
    this.pendingScroll = false;
    this.scrollToActive();
  }

  /** The notes whose range starts at this source line. */
  marksAt(sourceLine: number | null): readonly string[] {
    return sourceLine === null ? NO_MARKS : (this.marksByLine().get(sourceLine) ?? NO_MARKS);
  }

  isActive(index: number): boolean {
    const r = this.effectiveRange();
    return r !== null && index >= r.start && index <= r.end;
  }

  isRangeStart(index: number): boolean {
    const r = this.effectiveRange();
    return r !== null && index === r.start;
  }

  isRangeEnd(index: number): boolean {
    const r = this.effectiveRange();
    return r !== null && index === r.end;
  }

  /** jsdom (unit tests) has no `scrollIntoView` — guarded so tests don't throw. */
  private scrollToActive(): void {
    const el = this.codeEl?.nativeElement.querySelector(ACTIVE_ROW_SELECTOR) as HTMLElement | null;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
}
