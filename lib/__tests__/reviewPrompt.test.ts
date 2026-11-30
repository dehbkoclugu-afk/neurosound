import { shouldAskForReview, ReviewState } from '../reviewPrompt';

const DAY = 24 * 60 * 60 * 1000;
const ready: ReviewState = { sessionCount: 3, listenedSeconds: 30 * 60, reviewAskCount: 0, reviewAskedAt: null };
const now = 100 * DAY;

describe('shouldAskForReview', () => {
  it('asks after a real stretch once the user is engaged', () => {
    expect(shouldAskForReview(ready, 5 * 60, true, now)).toBe(true);
  });
  it('never asks from the background (mid-sleep)', () => {
    expect(shouldAskForReview(ready, 60 * 60, false, now)).toBe(false);
  });
  it('waits for a real stretch, enough sessions and enough listening', () => {
    expect(shouldAskForReview(ready, 4 * 60, true, now)).toBe(false);
    expect(shouldAskForReview({ ...ready, sessionCount: 2 }, 600, true, now)).toBe(false);
    expect(shouldAskForReview({ ...ready, listenedSeconds: 29 * 60 }, 600, true, now)).toBe(false);
  });
  it('asks at most three times, two months apart', () => {
    expect(shouldAskForReview({ ...ready, reviewAskCount: 1, reviewAskedAt: now - 59 * DAY }, 600, true, now)).toBe(false);
    expect(shouldAskForReview({ ...ready, reviewAskCount: 1, reviewAskedAt: now - 60 * DAY }, 600, true, now)).toBe(true);
    expect(shouldAskForReview({ ...ready, reviewAskCount: 3, reviewAskedAt: now - 365 * DAY }, 600, true, now)).toBe(false);
  });
});
