import { access, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BallDto,
  MatchDto,
  WsVoiceCommentaryEvent,
} from '@krikbuzz/types';
import {
  classifyDeliveryAudioEvents,
  COMMENTARY_AUDIO_MANIFEST,
  CommentaryAudioSelector,
  DeliveryAudioArbitrator,
  type CommentaryAudioCategory,
  type StorageLike,
} from '../../web/src/lib/commentaryAudioRotation';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeMatch(overrides: Partial<MatchDto> = {}): MatchDto {
  return {
    id: 'match-rot-1',
    team1: 'India',
    team2: 'Australia',
    format: 'T20',
    venue: 'Wankhede',
    scheduledAt: null,
    tournamentName: null,
    oversLimit: 20,
    tossWinner: null,
    tossDecision: null,
    resultType: null,
    winnerTeam: null,
    resultText: null,
    status: 'LIVE',
    currentInnings: 1,
    isSimulated: true,
    innings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeBall(overrides: Partial<BallDto> = {}): BallDto {
  return {
    id: 'ball-1',
    matchId: 'match-rot-1',
    innings: 1,
    seq: 1,
    over: 1,
    ball: 1,
    runs: 0,
    extras: 0,
    extraType: null,
    wicket: false,
    dismissalType: null,
    strikerId: null,
    nonStrikerId: null,
    bowlerId: null,
    dismissedPlayerId: null,
    fielderId: null,
    strikerName: null,
    nonStrikerName: null,
    bowlerName: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Prerecorded Cricket Commentary Audio Rotation System', () => {
  it('verifies every registered file in COMMENTARY_AUDIO_MANIFEST exists in apps/web/public/audio/commentary', async () => {
    const publicDir = path.resolve(
      __dirname,
      '../../web/public/audio/commentary',
    );
    const allFiles = Object.values(COMMENTARY_AUDIO_MANIFEST).flat();
    expect(allFiles.length).toBe(68);

    for (const fileName of allFiles) {
      const fullPath = path.join(publicDir, fileName);
      await expect(access(fullPath)).resolves.toBeUndefined();
      const info = await stat(fullPath);
      expect(info.size).toBeGreaterThan(10_000);
    }
  });

  it('never selects the same clip consecutively within a category and completes full rotation before repeating', () => {
    const selector = new CommentaryAudioSelector({
      storage: createMemoryStorage(),
    });

    const fourCount = COMMENTARY_AUDIO_MANIFEST.four.length; // 5
    const firstCycle: string[] = [];
    for (let i = 0; i < fourCount; i += 1) {
      const clip = selector.selectNextClip('four');
      expect(clip).toBeTruthy();
      firstCycle.push(clip!);
    }

    // Full rotation: all 5 unique clips played before any repeat
    expect(new Set(firstCycle).size).toBe(fourCount);

    // Reshuffled second cycle must not start with the last clip of firstCycle
    const nextClip = selector.selectNextClip('four');
    expect(nextClip).toBeTruthy();
    expect(nextClip).not.toBe(firstCycle[firstCycle.length - 1]);
  });

  it('enforces global anti-repetition across different categories and reshuffles without immediate repeat', () => {
    const selector = new CommentaryAudioSelector({
      manifest: {
        dot: ['shared_a.mp3', 'dot_b.mp3'],
        single: ['shared_a.mp3', 'single_b.mp3'],
        double: ['double_01.mp3'],
        four: ['four_01.mp3'],
        six: ['six_01.mp3'],
        wicket: ['wicket_01.mp3'],
        extra_wide: ['extra_wide_01.mp3'],
        extra_bye: ['extra_bye_01.mp3'],
        over_end: ['over_end_01.mp3'],
        general: ['general_01.mp3', 'general_02.mp3'],
        result_win: ['result_win_01.mp3'],
        result_close: ['result_close_01.mp3'],
      },
      storage: createMemoryStorage(),
    });

    let prev: string | null = null;
    const categories: CommentaryAudioCategory[] = ['dot', 'single', 'dot', 'single'];
    for (let i = 0; i < 20; i += 1) {
      const cat = categories[i % categories.length]!;
      const chosen = selector.selectNextClip(cat);
      expect(chosen).toBeTruthy();
      expect(chosen).not.toBe(prev);
      prev = chosen;
    }

    // Single-clip category never repeats consecutively when already globalLastPlayed
    const wide1 = selector.selectNextClip('extra_wide');
    expect(wide1).toBe('extra_wide_01.mp3');
    const wide2 = selector.selectNextClip('extra_wide');
    expect(wide2).toBeNull();
    const wideWithFallback = selector.selectNextClip('extra_wide', {
      allowGeneralFallback: true,
    });
    expect(wideWithFallback).toMatch(/^general_/);
  });

  it('handles missing/failed audio files gracefully by skipping them and falling back', () => {
    const selector = new CommentaryAudioSelector({
      storage: createMemoryStorage(),
    });

    const first = selector.selectNextClip('four')!;
    selector.markClipFailed(first);
    expect(selector.isClipFailed(first)).toBe(true);

    // Next 4 selections from 'four' should never return the failed clip
    const remaining: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const clip = selector.selectNextClip('four')!;
      expect(clip).not.toBe(first);
      remaining.push(clip);
    }
    expect(new Set(remaining).size).toBe(4);
  });

  it('maps structured cricket events accurately, plays over_end once per over, and plays match result once per match', () => {
    const storage = createMemoryStorage();
    const selector = new CommentaryAudioSelector({ storage });
    const match = makeMatch();

    // Dot ball
    expect(
      classifyDeliveryAudioEvents(makeBall({ runs: 0 }), match, selector).map(
        (e) => e.category,
      ),
    ).toEqual(['dot']);

    // Wicket prioritized over runs
    expect(
      classifyDeliveryAudioEvents(
        makeBall({ runs: 1, wicket: true }),
        match,
        selector,
      ).map((e) => e.category),
    ).toEqual(['wicket']);

    // Wide & Bye
    expect(
      classifyDeliveryAudioEvents(
        makeBall({ runs: 0, extras: 1, extraType: 'WIDE' }),
        match,
        selector,
      ).map((e) => e.category),
    ).toEqual(['extra_wide']);

    expect(
      classifyDeliveryAudioEvents(
        makeBall({ runs: 0, extras: 1, extraType: 'LEG_BYE' }),
        match,
        selector,
      ).map((e) => e.category),
    ).toEqual(['extra_bye']);

    // End of over plays once per over even if ball 6 event is re-evaluated
    const overEndBall = makeBall({ over: 1, ball: 6, runs: 1 });
    expect(
      classifyDeliveryAudioEvents(overEndBall, match, selector).map(
        (e) => e.category,
      ),
    ).toEqual(['single', 'over_end']);
    expect(
      classifyDeliveryAudioEvents(overEndBall, match, selector).map(
        (e) => e.category,
      ),
    ).toEqual(['single']);

    // Match result plays only when COMPLETED and confirmed, and only once per match
    const completedWin = makeMatch({
      status: 'COMPLETED',
      resultType: 'WIN',
      winnerTeam: 'India',
      resultText: 'India won by 5 wickets',
    });
    expect(
      classifyDeliveryAudioEvents(
        makeBall({ over: 2, ball: 6, runs: 4 }),
        completedWin,
        selector,
      ).map((e) => e.category),
    ).toEqual(['four', 'result_win']);

    // Repeated evaluation for same completed match must NOT play result_win again
    expect(
      classifyDeliveryAudioEvents(
        makeBall({ over: 2, ball: 6, runs: 4 }),
        completedWin,
        selector,
      ).map((e) => e.category),
    ).toEqual(['four']);

    // Persisted rotation state survives page refresh (new selector sharing storage)
    const afterRefresh = new CommentaryAudioSelector({ storage });
    expect(afterRefresh.hasPlayedOver(match.id, 1, 1)).toBe(true);
    expect(afterRefresh.hasPlayedResult(match.id)).toBe(true);
    expect(afterRefresh.getGlobalLastPlayed()).toBe(selector.getGlobalLastPlayed());
  });

  describe('DeliveryAudioArbitrator (AI vs Prerecorded sequential duplicate prevention)', () => {
    function makeAiVoiceEvent(
      matchId: string,
      innings: number,
      seq: number,
    ): WsVoiceCommentaryEvent {
      return {
        type: 'voice_commentary',
        matchId,
        innings,
        seq,
        text: `AI commentary for ball ${seq}`,
        audioUrl: `/api/matches/${matchId}/voice-commentary/${innings}/${seq}/audio`,
        createdAt: new Date().toISOString(),
        isFallback: false,
        providerState: 'AVAILABLE',
        voiceCommentary: {
          id: `vc-${matchId}-${innings}-${seq}`,
          matchId,
          innings,
          seq,
          text: `AI commentary for ball ${seq}`,
          audioUrl: `/api/matches/${matchId}/voice-commentary/${innings}/${seq}/audio`,
          audioFormat: 'MP3',
          createdAt: new Date().toISOString(),
          isFallback: false,
          providerState: 'AVAILABLE',
        },
      };
    }

    it('skips AI event when prerecorded commentary for the same delivery has already started or played', () => {
      const selector = new CommentaryAudioSelector({
        storage: createMemoryStorage(),
      });
      const arbitrator = new DeliveryAudioArbitrator();
      const match = makeMatch();
      const ball = makeBall({ seq: 1, runs: 4 });

      expect(
        arbitrator.enqueuePrerecordedDelivery(ball, match, selector, false),
      ).toBe(1);

      // Start playback of prerecorded clip
      const started = arbitrator.shiftNext(true);
      expect(started?.sourceKind).toBe('PRERECORDED');
      expect(
        arbitrator.hasStartedPrerecorded(`${match.id}:1:1`),
      ).toBe(true);

      // AI arrives while prerecorded is playing (or after it played) -> must be skipped
      const aiAdded = arbitrator.enqueueAiEvent(
        makeAiVoiceEvent(match.id, 1, 1),
        true,
      );
      expect(aiAdded).toBe(false);
      expect(arbitrator.getQueue()).toHaveLength(0);
    });

    it('removes queued (not yet started) prerecorded clip and plays AI audio when AI arrives before playback starts', () => {
      const selector = new CommentaryAudioSelector({
        storage: createMemoryStorage(),
      });
      const arbitrator = new DeliveryAudioArbitrator();
      const match = makeMatch();
      const ball = makeBall({ seq: 2, runs: 6 });

      // Enqueue prerecorded while another clip is playing (so seq 2 has NOT started yet)
      expect(
        arbitrator.enqueuePrerecordedDelivery(ball, match, selector, true),
      ).toBe(1);
      expect(arbitrator.getQueue()).toHaveLength(1);
      expect(arbitrator.getQueue()[0]?.sourceKind).toBe('PRERECORDED');

      // AI arrives before seq 2 starts -> prerecorded removed, AI queued
      const aiAdded = arbitrator.enqueueAiEvent(
        makeAiVoiceEvent(match.id, 1, 2),
        true,
      );
      expect(aiAdded).toBe(true);
      expect(arbitrator.getQueue()).toHaveLength(1);
      expect(arbitrator.getQueue()[0]?.sourceKind).toBe('AI');
    });

    it('suppresses prerecorded clip when AI arrives first and still plays different deliveries normally', () => {
      const selector = new CommentaryAudioSelector({
        storage: createMemoryStorage(),
      });
      const arbitrator = new DeliveryAudioArbitrator();
      const match = makeMatch();

      // AI arrives first for seq 1
      expect(
        arbitrator.enqueueAiEvent(makeAiVoiceEvent(match.id, 1, 1), false),
      ).toBe(true);
      // Duplicate AI event for seq 1 is ignored
      expect(
        arbitrator.enqueueAiEvent(makeAiVoiceEvent(match.id, 1, 1), false),
      ).toBe(false);
      // Prerecorded for seq 1 is suppressed
      expect(
        arbitrator.enqueuePrerecordedDelivery(
          makeBall({ seq: 1, runs: 4 }),
          match,
          selector,
          false,
        ),
      ).toBe(0);

      // Different delivery (seq 2) plays normally
      expect(
        arbitrator.enqueuePrerecordedDelivery(
          makeBall({ seq: 2, runs: 1 }),
          match,
          selector,
          false,
        ),
      ).toBe(1);
      expect(arbitrator.getQueue()).toHaveLength(2);
      expect(arbitrator.getQueue().map((c) => `${c.seq}:${c.sourceKind}`)).toEqual([
        '1:AI',
        '2:PRERECORDED',
      ]);
    });

    it('clears delivery tracking when switching matches', () => {
      const selector = new CommentaryAudioSelector({
        storage: createMemoryStorage(),
      });
      const arbitrator = new DeliveryAudioArbitrator();
      const matchA = makeMatch({ id: 'match-a' });
      const ballA = makeBall({ matchId: 'match-a', seq: 1, runs: 4 });

      arbitrator.enqueuePrerecordedDelivery(ballA, matchA, selector, false);
      arbitrator.shiftNext(true);
      expect(arbitrator.hasStartedPrerecorded('match-a:1:1')).toBe(true);

      arbitrator.reset();
      expect(arbitrator.hasStartedPrerecorded('match-a:1:1')).toBe(false);
      expect(arbitrator.getQueueLength()).toBe(0);

      // After reset, same (innings, seq) on a new match (or re-entered match) works cleanly
      const matchB = makeMatch({ id: 'match-b' });
      const ballB = makeBall({ matchId: 'match-b', seq: 1, runs: 6 });
      expect(
        arbitrator.enqueuePrerecordedDelivery(ballB, matchB, selector, false),
      ).toBe(1);
    });

    it('skips ordinary ball commentary when another clip is already playing to prevent lag or overlap', () => {
      const selector = new CommentaryAudioSelector({
        storage: createMemoryStorage(),
      });
      const arbitrator = new DeliveryAudioArbitrator(2);
      const match = makeMatch();

      const skippedDot = arbitrator.enqueuePrerecordedDelivery(
        makeBall({ seq: 1, runs: 0 }),
        match,
        selector,
        true,
      );
      expect(skippedDot).toBe(0);
      expect(arbitrator.getQueueLength()).toBe(0);

      // Important boundary/wicket events still queue cleanly
      const queuedFour = arbitrator.enqueuePrerecordedDelivery(
        makeBall({ seq: 2, runs: 4 }),
        match,
        selector,
        true,
      );
      expect(queuedFour).toBe(1);
      expect(arbitrator.getQueueLength()).toBe(1);
    });
  });
});
