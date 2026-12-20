import { MarkupBlock, QuoteBlock, blocksOf as sharedBlocksOf } from '../../shared/markup/blocks';
import { DiaryEntry } from './diary-contract';

const DATE_PART_WIDTH = 2;

export type { MarkupSpan as DiarySpan } from '../../shared/markup/blocks';

/** The diary never reads quotes, so its blocks are the shared ones less the quote kind. */
export type DiaryBlock = Exclude<MarkupBlock, QuoteBlock>;
export { swipeDirection, type TouchPoint } from '../../shared/utils/swipe';

/** The diary's blocks: the shared markup with quotes off, so a `>` line stays plain text. */
export function blocksOf(body: string): DiaryBlock[] {
  // With quotes off the parser never makes a quote block, so the narrowing is safe.
  return sharedBlocksOf(body) as DiaryBlock[];
}

/**
 * The list with `entry` put in place of its older copy, newest date first (the saved one leads its date).
 * `replacesId` is the id the entry had before the save; a rename gives it a new id.
 */
export function placeEntry(list: readonly DiaryEntry[], entry: DiaryEntry, replacesId: string = entry.id): DiaryEntry[] {
  const others = list.filter((existing) => existing.id !== replacesId && existing.id !== entry.id);
  return [entry, ...others].sort((a, b) => b.date.localeCompare(a.date));
}

/** The entries either side of the open one; `entries` is newest first, so previous is the older (next index). */
export function neighborsOf(
  entries: readonly DiaryEntry[],
  id: string,
): { previous: DiaryEntry | null; next: DiaryEntry | null } {
  const index = entries.findIndex((entry) => entry.id === id);
  if (index === -1) return { previous: null, next: null };
  return { previous: entries[index + 1] ?? null, next: entries[index - 1] ?? null };
}

/** Today's local date as YYYY-MM-DD. */
export function todayLocal(now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(DATE_PART_WIDTH, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
