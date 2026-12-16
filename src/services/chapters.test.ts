import { describe, expect, it } from 'vitest';
import { parseChapters } from './youtube';

describe('YouTube chapters', () => {
  it('reads the usual "0:00 Title" list', () => {
    const d = `The full tape.\n\n0:00 Intro\n2:41 Sossaholic\n6:03 - Switch Gears (feat. Someone)\n1:02:10 Outro\n\nStream it everywhere`;
    expect(parseChapters(d, 4000)).toEqual([
      { start: 0, title: 'Intro' },
      { start: 161, title: 'Sossaholic' },
      { start: 363, title: 'Switch Gears (feat. Someone)' },
      { start: 3730, title: 'Outro' },
    ]);
  });

  it('handles numbered lists, brackets and timestamps at the end', () => {
    const d = `1. Intro 0:00\n2. Second Song (3:15)\n3. [7:40] Third`;
    expect(parseChapters(d).map((c) => [c.start, c.title])).toEqual([
      [0, 'Intro'],
      [195, 'Second Song'],
      [460, 'Third'],
    ]);
  });

  it('follows YouTube’s rules: starts at 0:00, three or more, 10 s apart', () => {
    expect(parseChapters('1:00 a\n2:00 b\n3:00 c')).toEqual([]);
    expect(parseChapters('0:00 a\n2:00 b')).toEqual([]);
    expect(parseChapters('0:00 a\n0:05 b\n3:00 c')).toEqual([]);
    expect(parseChapters('no times here')).toEqual([]);
  });
});
