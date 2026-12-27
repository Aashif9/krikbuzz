import type {
  BallDto,
  MatchDto,
  WsVoiceCommentaryEvent,
} from '@krikbuzz/types';

export type CommentaryAudioCategory =
  | 'dot'
  | 'single'
  | 'double'
  | 'four'
  | 'six'
  | 'wicket'
  | 'extra_wide'
  | 'extra_bye'
  | 'over_end'
  | 'general'
  | 'result_win'
  | 'result_close';

export interface CommentaryAudioEvent {
  category: CommentaryAudioCategory;
  priority: 'important' | 'ordinary';
  label: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'krikbuzz_commentary_audio_rotation_v1';
const RECENT_HISTORY_LIMIT = 6;
const AUDIO_BASE_PATH = '/audio/commentary';

function makeRange(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    return `${prefix}_${num}.mp3`;
  });
}

// Verified manifest of the 68 MP3 recordings discovered in /audios.
export const COMMENTARY_AUDIO_MANIFEST: Record<
  CommentaryAudioCategory,
  readonly string[]
> = {
  dot: makeRange('dot', 20),
  single: makeRange('single', 12),
  double: makeRange('double', 10),
  four: makeRange('four', 5),
  six: makeRange('six', 5),
  wicket: makeRange('wicket', 5),
  extra_wide: ['extra_wide_01.mp3'],
  extra_bye: ['extra_bye_01.mp3'],
  over_end: makeRange('over_end', 3),
  general: makeRange('general', 3),
  result_win: ['result_win_01.mp3', 'result_win_02.mp3'],
  result_close: ['result_close_01.mp3'],
};

export function resolveCommentaryClipUrl(clipId: string): string {
  return `${AUDIO_BASE_PATH}/${encodeURIComponent(clipId)}`;
}

function shuffleArray<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

interface PersistedRotationState {
  queues: Partial<Record<CommentaryAudioCategory, string[]>>;
  lastByCategory: Partial<Record<CommentaryAudioCategory, string>>;
  globalLastPlayed: string | null;
  recentHistory: string[];
  playedOvers: string[];
  playedResults: string[];
}

export interface CommentaryAudioSelectorOptions {
  manifest?: Record<CommentaryAudioCategory, readonly string[]>;
  storage?: StorageLike | null;
  rng?: () => number;
}

export class CommentaryAudioSelector {
  private readonly manifest: Record<CommentaryAudioCategory, readonly string[]>;
  private readonly storage: StorageLike | null;
  private readonly rng: () => number;

  private readonly queues = new Map<CommentaryAudioCategory, string[]>();
  private readonly lastByCategory = new Map<CommentaryAudioCategory, string>();
  private readonly failedClips = new Set<string>();
  private readonly playedOvers = new Set<string>();
  private readonly playedResults = new Set<string>();
  private globalLastPlayed: string | null = null;
  private recentHistory: string[] = [];

  constructor(options: CommentaryAudioSelectorOptions = {}) {
    this.manifest = options.manifest ?? COMMENTARY_AUDIO_MANIFEST;
    this.rng = options.rng ?? Math.random;
    if (options.storage !== undefined) {
      this.storage = options.storage;
    } else if (typeof window !== 'undefined') {
      try {
        this.storage = window.localStorage;
      } catch {
        this.storage = null;
      }
    } else {
      this.storage = null;
    }

    this.restoreState();
  }

  getGlobalLastPlayed(): string | null {
    return this.globalLastPlayed;
  }

  getCategoryLastPlayed(category: CommentaryAudioCategory): string | null {
    return this.lastByCategory.get(category) ?? null;
  }

  hasPlayedOver(matchId: string, innings: number, over: number): boolean {
    return this.playedOvers.has(`${matchId}:${innings}:${over}`);
  }

  markOverPlayed(matchId: string, innings: number, over: number): void {
    this.playedOvers.add(`${matchId}:${innings}:${over}`);
    this.persistState();
  }

  hasPlayedResult(matchId: string): boolean {
    return this.playedResults.has(matchId);
  }

  markResultPlayed(matchId: string): void {
    this.playedResults.add(matchId);
    this.persistState();
  }

  markClipFailed(clipId: string): void {
    this.failedClips.add(clipId);
    for (const [cat, q] of this.queues.entries()) {
      const filtered = q.filter((id) => id !== clipId);
      this.queues.set(cat, filtered);
    }
    this.persistState();
  }

  isClipFailed(clipId: string): boolean {
    return this.failedClips.has(clipId);
  }

  private getAvailableClips(category: CommentaryAudioCategory): string[] {
    const all = this.manifest[category] ?? [];
    return all.filter((id) => !this.failedClips.has(id));
  }

  private buildShuffledQueue(category: CommentaryAudioCategory): string[] {
    const available = this.getAvailableClips(category);
    if (available.length <= 1) {
      return [...available];
    }

    const shuffled = shuffleArray(available, this.rng);
    const prevInCategory = this.lastByCategory.get(category) ?? null;

    // Ensure the first clip of a fresh/reshuffled cycle is never the previous clip.
    if (
      (shuffled[0] === prevInCategory || shuffled[0] === this.globalLastPlayed) &&
      shuffled.length > 1
    ) {
      const swapIndex = shuffled.findIndex(
        (id, idx) =>
          idx > 0 && id !== prevInCategory && id !== this.globalLastPlayed,
      );
      const targetIdx = swapIndex > 0 ? swapIndex : 1;
      const first = shuffled[0]!;
      shuffled[0] = shuffled[targetIdx]!;
      shuffled[targetIdx] = first;
    }

    return shuffled;
  }

  selectNextClip(
    category: CommentaryAudioCategory,
    options: { allowGeneralFallback?: boolean; extraExcludes?: Set<string> } = {},
  ): string | null {
    const selected = this.pickFromCategory(category, options.extraExcludes);
    if (selected) {
      return selected;
    }

    if (options.allowGeneralFallback && category !== 'general') {
      return this.pickFromCategory('general', options.extraExcludes);
    }

    return null;
  }

  private pickFromCategory(
    category: CommentaryAudioCategory,
    extraExcludes?: Set<string>,
  ): string | null {
    const available = this.getAvailableClips(category);
    if (available.length === 0) {
      return null;
    }

    let queue = this.queues.get(category);
    if (!queue || queue.length === 0) {
      queue = this.buildShuffledQueue(category);
      this.queues.set(category, queue);
    } else {
      queue = queue.filter((id) => !this.failedClips.has(id));
      if (queue.length === 0) {
        queue = this.buildShuffledQueue(category);
      }
      this.queues.set(category, queue);
    }

    const prevInCategory = this.lastByCategory.get(category) ?? null;
    const isEligible = (id: string): boolean =>
      id !== this.globalLastPlayed && !extraExcludes?.has(id);

    // 1. Prefer a clip not matching globalLastPlayed, prevInCategory, or recentHistory.
    let pickIdx = queue.findIndex(
      (id) =>
        isEligible(id) &&
        id !== prevInCategory &&
        !this.recentHistory.includes(id),
    );

    // 2. Otherwise pick any clip not matching globalLastPlayed or prevInCategory.
    if (pickIdx === -1) {
      pickIdx = queue.findIndex(
        (id) => isEligible(id) && id !== prevInCategory,
      );
    }

    // 3. Otherwise pick any clip not matching globalLastPlayed (e.g. single-clip category).
    if (pickIdx === -1) {
      pickIdx = queue.findIndex((id) => isEligible(id));
    }

    // 4. If the queue was partially exhausted and only blocked items remain, reshuffle.
    if (pickIdx === -1 && available.length > 1) {
      queue = this.buildShuffledQueue(category);
      this.queues.set(category, queue);
      pickIdx = queue.findIndex((id) => isEligible(id));
    }

    if (pickIdx === -1) {
      return null;
    }

    const [chosen] = queue.splice(pickIdx, 1);
    if (!chosen) {
      return null;
    }

    this.lastByCategory.set(category, chosen);
    this.globalLastPlayed = chosen;
    this.recentHistory = [
      chosen,
      ...this.recentHistory.filter((id) => id !== chosen),
    ].slice(0, RECENT_HISTORY_LIMIT);

    this.persistState();
    return chosen;
  }

  private persistState(): void {
    if (!this.storage) {
      return;
    }
    try {
      const queuesObj: Partial<Record<CommentaryAudioCategory, string[]>> = {};
      for (const [k, v] of this.queues.entries()) {
        queuesObj[k] = v;
      }
      const lastObj: Partial<Record<CommentaryAudioCategory, string>> = {};
      for (const [k, v] of this.lastByCategory.entries()) {
        lastObj[k] = v;
      }
      const payload: PersistedRotationState = {
        queues: queuesObj,
        lastByCategory: lastObj,
        globalLastPlayed: this.globalLastPlayed,
        recentHistory: this.recentHistory,
        playedOvers: Array.from(this.playedOvers).slice(-40),
        playedResults: Array.from(this.playedResults).slice(-20),
      };
      this.storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota/access errors.
    }
  }

  private restoreState(): void {
    if (!this.storage) {
      return;
    }
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as Partial<PersistedRotationState>;
      if (parsed.queues && typeof parsed.queues === 'object') {
        for (const [cat, list] of Object.entries(parsed.queues)) {
          const validSet = new Set(
            this.manifest[cat as CommentaryAudioCategory] ?? [],
          );
          if (Array.isArray(list)) {
            this.queues.set(
              cat as CommentaryAudioCategory,
              list.filter((id) => typeof id === 'string' && validSet.has(id)),
            );
          }
        }
      }
      if (parsed.lastByCategory && typeof parsed.lastByCategory === 'object') {
        for (const [cat, id] of Object.entries(parsed.lastByCategory)) {
          if (typeof id === 'string') {
            this.lastByCategory.set(cat as CommentaryAudioCategory, id);
          }
        }
      }
      if (typeof parsed.globalLastPlayed === 'string') {
        this.globalLastPlayed = parsed.globalLastPlayed;
      }
      if (Array.isArray(parsed.recentHistory)) {
        this.recentHistory = parsed.recentHistory
          .filter((id): id is string => typeof id === 'string')
          .slice(0, RECENT_HISTORY_LIMIT);
      }
      if (Array.isArray(parsed.playedOvers)) {
        for (const key of parsed.playedOvers) {
          if (typeof key === 'string') this.playedOvers.add(key);
        }
      }
      if (Array.isArray(parsed.playedResults)) {
        for (const key of parsed.playedResults) {
          if (typeof key === 'string') this.playedResults.add(key);
        }
      }
    } catch {
      // Ignore corrupted persisted state.
    }
  }
}

export function classifyDeliveryAudioEvents(
  ball: BallDto,
  match: MatchDto,
  selector: CommentaryAudioSelector,
  options: { allowGeneral?: boolean } = {},
): CommentaryAudioEvent[] {
  const events: CommentaryAudioEvent[] = [];

  const isLegalBall =
    ball.extraType !== 'WIDE' && ball.extraType !== 'NO_BALL';
  const isOverComplete = isLegalBall && ball.ball === 6;

  // 1. Primary delivery event (prioritise wicket & boundaries over ordinary runs)
  if (ball.wicket) {
    events.push({
      category: 'wicket',
      priority: 'important',
      label: `Wicket on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.runs === 6) {
    events.push({
      category: 'six',
      priority: 'important',
      label: `Six on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.runs === 4) {
    events.push({
      category: 'four',
      priority: 'important',
      label: `Four on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.extraType === 'WIDE') {
    events.push({
      category: 'extra_wide',
      priority: 'ordinary',
      label: `Wide on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    events.push({
      category: 'extra_bye',
      priority: 'ordinary',
      label: `${ball.extraType === 'LEG_BYE' ? 'Leg bye' : 'Bye'} on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.extraType === 'NO_BALL') {
    // No dedicated no-ball audio exists; map to batter runs if a clip exists.
    if (ball.runs === 2) {
      events.push({
        category: 'double',
        priority: 'ordinary',
        label: `2 runs off no-ball on ${ball.over}.${ball.ball}`,
      });
    } else if (ball.runs === 1) {
      events.push({
        category: 'single',
        priority: 'ordinary',
        label: `1 run off no-ball on ${ball.over}.${ball.ball}`,
      });
    }
  } else if (ball.runs === 0) {
    events.push({
      category: 'dot',
      priority: 'ordinary',
      label: `Dot ball on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.runs === 1) {
    events.push({
      category: 'single',
      priority: 'ordinary',
      label: `Single on ${ball.over}.${ball.ball}`,
    });
  } else if (ball.runs === 2) {
    events.push({
      category: 'double',
      priority: 'ordinary',
      label: `Double on ${ball.over}.${ball.ball}`,
    });
  } else if (
    options.allowGeneral &&
    match.status !== 'COMPLETED'
  ) {
    events.push({
      category: 'general',
      priority: 'ordinary',
      label: `Delivery ${ball.over}.${ball.ball}`,
    });
  }

  // 2. End-of-over commentary (at most once per over, never after match completion)
  if (
    isOverComplete &&
    match.status !== 'COMPLETED' &&
    !selector.hasPlayedOver(match.id, ball.innings, ball.over)
  ) {
    selector.markOverPlayed(match.id, ball.innings, ball.over);
    events.push({
      category: 'over_end',
      priority: 'important',
      label: `End of over ${ball.over}`,
    });
  }

  // 3. Confirmed match result commentary (at most once per match)
  if (
    match.status === 'COMPLETED' &&
    match.resultType &&
    !selector.hasPlayedResult(match.id)
  ) {
    selector.markResultPlayed(match.id);
    if (match.resultType === 'WIN') {
      events.push({
        category: 'result_win',
        priority: 'important',
        label: match.resultText ?? 'Match won',
      });
    } else {
      events.push({
        category: 'result_close',
        priority: 'important',
        label: match.resultText ?? 'Match completed',
      });
    }
  }

  return events;
}

export interface QueuedAudioClip {
  deliveryKey: string;
  itemKey: string;
  innings: number;
  seq: number;
  priority: 'important' | 'ordinary';
  sourceKind: 'AI' | 'PRERECORDED';
  category?: CommentaryAudioCategory;
  clipId?: string;
  audioUrl: string;
  text: string;
  retryCount?: number;
}

export class DeliveryAudioArbitrator {
  private readonly maxQueueSize: number;
  private queue: QueuedAudioClip[] = [];
  private readonly seenItemKeys = new Set<string>();
  private readonly seenDeliveryKeys = new Set<string>();
  private readonly aiDeliveryKeys = new Set<string>();
  private readonly startedPrerecordedKeys = new Set<string>();

  constructor(maxQueueSize = 5) {
    this.maxQueueSize = maxQueueSize;
  }

  getQueue(): readonly QueuedAudioClip[] {
    return this.queue;
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  shiftNext(isPlayingRefMark = true): QueuedAudioClip | undefined {
    const next = this.queue.shift();
    if (next && isPlayingRefMark && next.sourceKind === 'PRERECORDED') {
      this.startedPrerecordedKeys.add(next.deliveryKey);
    }
    return next;
  }

  unshiftRetry(clip: QueuedAudioClip): void {
    this.queue.unshift(clip);
  }

  clearQueue(): void {
    this.queue = [];
  }

  reset(): void {
    this.queue = [];
    this.seenItemKeys.clear();
    this.seenDeliveryKeys.clear();
    this.aiDeliveryKeys.clear();
    this.startedPrerecordedKeys.clear();
  }

  hasStartedPrerecorded(deliveryKey: string): boolean {
    return this.startedPrerecordedKeys.has(deliveryKey);
  }

  enqueueAiEvent(
    event: WsVoiceCommentaryEvent,
    isPlaying: boolean,
  ): boolean {
    const deliveryKey = `${event.matchId}:${event.innings}:${event.seq}`;

    // Skip AI audio if prerecorded commentary for this delivery already started or played.
    if (this.startedPrerecordedKeys.has(deliveryKey)) {
      return false;
    }

    this.aiDeliveryKeys.add(deliveryKey);

    // Replace any queued (not yet started) prerecorded clip for this delivery.
    this.queue = this.queue.filter(
      (item) =>
        !(item.deliveryKey === deliveryKey && item.sourceKind === 'PRERECORDED'),
    );

    return this.enqueueClip(
      {
        deliveryKey,
        itemKey: `${deliveryKey}:ai`,
        innings: event.innings,
        seq: event.seq,
        priority: 'important',
        sourceKind: 'AI',
        audioUrl: event.audioUrl,
        text: event.text,
      },
      isPlaying,
    );
  }

  enqueuePrerecordedDelivery(
    ball: BallDto,
    match: MatchDto,
    selector: CommentaryAudioSelector,
    isPlaying: boolean,
  ): number {
    const deliveryKey = `${match.id}:${ball.innings}:${ball.seq}`;
    if (
      this.seenDeliveryKeys.has(deliveryKey) ||
      this.aiDeliveryKeys.has(deliveryKey)
    ) {
      return 0;
    }
    this.seenDeliveryKeys.add(deliveryKey);

    const audioEvents = classifyDeliveryAudioEvents(ball, match, selector);
    let enqueued = 0;

    for (const evt of audioEvents) {
      const clipId = selector.selectNextClip(evt.category, {
        allowGeneralFallback:
          evt.category === 'extra_wide' || evt.category === 'extra_bye',
      });
      if (!clipId) {
        continue;
      }

      const added = this.enqueueClip(
        {
          deliveryKey,
          itemKey: `${deliveryKey}:${evt.category}`,
          innings: ball.innings,
          seq: ball.seq,
          priority: evt.priority,
          sourceKind: 'PRERECORDED',
          category: evt.category,
          clipId,
          audioUrl: resolveCommentaryClipUrl(clipId),
          text: evt.label,
        },
        isPlaying,
      );
      if (added) {
        enqueued += 1;
      }
    }

    return enqueued;
  }

  private enqueueClip(clip: QueuedAudioClip, isPlaying: boolean): boolean {
    if (this.seenItemKeys.has(clip.itemKey)) {
      return false;
    }

    // Skip ordinary ball commentary whenever audio is already playing to prevent overlap or lag.
    if (clip.priority === 'ordinary' && isPlaying) {
      return false;
    }

    this.seenItemKeys.add(clip.itemKey);

    const nextQueue = [...this.queue, clip].sort((a, b) => {
      if (a.innings !== b.innings) {
        return a.innings - b.innings;
      }
      return a.seq - b.seq;
    });

    while (nextQueue.length > this.maxQueueSize) {
      const ordinaryIdx = nextQueue.findIndex(
        (item) => item.priority === 'ordinary',
      );
      if (ordinaryIdx >= 0) {
        nextQueue.splice(ordinaryIdx, 1);
      } else {
        nextQueue.shift();
      }
    }

    this.queue = nextQueue;
    return true;
  }
}
