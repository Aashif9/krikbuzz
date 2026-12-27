import type { AskMatchResponse } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import {
  sharedAiControlService,
  type AiControlService,
} from './aiControl.service';
import { createDefaultAiProvider, type AiProvider } from './aiProvider.service';
import {
  calculateRunRate,
  formatOvers,
  isLegalDelivery,
} from './cricketScoring.service';
import { getMatchScorecard, resolveInningsTeams } from './scorecard.service';

const UNAVAILABLE_ANSWER =
  'That information is not available in the match record yet.';

interface OverSummaryFact {
  inningsNumber: number;
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface MatchFacts {
  matchId: string;
  team1: string;
  team2: string;
  format: string;
  venue: string | null;
  tournamentName: string | null;
  oversLimit: number;
  status: string;
  currentInnings: number;
  tossWinner: string | null;
  tossDecision: string | null;
  resultText: string | null;
  innings: Array<{
    inningsNumber: number;
    status: string;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    wicketsRemaining: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    strikerName: string | null;
    nonStrikerName: string | null;
    bowlerName: string | null;
  }>;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  lastOver: OverSummaryFact | null;
  previousOver: OverSummaryFact | null;
  highestScorer: {
    inningsNumber: number;
    playerName: string;
    runs: number;
    balls: number;
    strikeRate: number;
  } | null;
  highestWicketTaker: {
    inningsNumber: number;
    playerName: string;
    wickets: number;
    runsConceded: number;
    overs: string;
  } | null;
  totalBallsRecorded: number;
  recentBalls: Array<{
    seq: number;
    innings: number;
    over: number;
    ball: number;
    runs: number;
    extras: number;
    extraType: string | null;
    wicket: boolean;
    strikerName: string | null;
    bowlerName: string | null;
  }>;
}

export async function buildMatchFacts(matchId: string): Promise<MatchFacts> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const [totalBallsRecorded, allBalls, scorecard] = await Promise.all([
    prisma.ball.count({ where: { matchId } }),
    prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    }),
    getMatchScorecard(matchId).catch(() => null),
  ]);

  const inningsFacts = match.innings.map((inn) => {
    const teams = resolveInningsTeams(match, inn.inningsNumber);
    return {
      inningsNumber: inn.inningsNumber,
      status: inn.status,
      battingTeam: teams.battingTeam,
      bowlingTeam: teams.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      wicketsRemaining: Math.max(0, 10 - inn.wickets),
      legalBalls: inn.legalBalls,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
      strikerName: inn.strikerName,
      nonStrikerName: inn.nonStrikerName,
      bowlerName: inn.bowlerName,
    };
  });

  const firstInnings = inningsFacts.find((inn) => inn.inningsNumber === 1);
  const secondInnings = inningsFacts.find((inn) => inn.inningsNumber === 2);
  const target =
    match.currentInnings === 2 && firstInnings ? firstInnings.runs + 1 : null;
  const runsNeeded =
    target !== null && secondInnings
      ? Math.max(0, target - secondInnings.runs)
      : null;
  const maxBalls = match.oversLimit * 6;
  const ballsRemaining =
    target !== null && secondInnings
      ? Math.max(0, maxBalls - secondInnings.legalBalls)
      : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2))
      : null;

  // Group balls by (innings, over) for deterministic over summaries
  const overMap = new Map<string, OverSummaryFact>();
  for (const b of allBalls) {
    const key = `${b.innings}:${b.over}`;
    const existing = overMap.get(key) ?? {
      inningsNumber: b.innings,
      overNumber: b.over,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    };
    existing.runs += b.runs + b.extras;
    if (b.wicket) existing.wickets += 1;
    if (isLegalDelivery(b.extraType)) existing.legalBalls += 1;
    overMap.set(key, existing);
  }
  const overList = Array.from(overMap.values());
  const lastOver = overList.length > 0 ? overList[overList.length - 1]! : null;
  const previousOver =
    overList.length > 1 ? overList[overList.length - 2]! : null;

  let highestScorer: MatchFacts['highestScorer'] = null;
  let highestWicketTaker: MatchFacts['highestWicketTaker'] = null;

  if (scorecard) {
    for (const inn of scorecard.innings) {
      for (const bat of inn.batting) {
        if (!highestScorer || bat.runs > highestScorer.runs) {
          highestScorer = {
            inningsNumber: inn.inningsNumber,
            playerName: bat.playerName,
            runs: bat.runs,
            balls: bat.balls,
            strikeRate: bat.strikeRate,
          };
        }
      }
      for (const bowl of inn.bowling) {
        if (
          !highestWicketTaker ||
          bowl.wickets > highestWicketTaker.wickets ||
          (bowl.wickets === highestWicketTaker.wickets &&
            bowl.runsConceded < highestWicketTaker.runsConceded)
        ) {
          if (bowl.wickets > 0) {
            highestWicketTaker = {
              inningsNumber: inn.inningsNumber,
              playerName: bowl.playerName,
              wickets: bowl.wickets,
              runsConceded: bowl.runsConceded,
              overs: bowl.overs,
            };
          }
        }
      }
    }
  }

  const recentBalls = allBalls.slice(-12).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: b.over,
    ball: b.ball,
    runs: b.runs,
    extras: b.extras,
    extraType: b.extraType,
    wicket: b.wicket,
    strikerName: b.strikerName,
    bowlerName: b.bowlerName,
  }));

  return {
    matchId: match.id,
    team1: match.team1,
    team2: match.team2,
    format: match.format,
    venue: match.venue,
    tournamentName: match.tournamentName,
    oversLimit: match.oversLimit,
    status: match.status,
    currentInnings: match.currentInnings,
    tossWinner: match.tossWinner,
    tossDecision: match.tossDecision,
    resultText: match.resultText,
    innings: inningsFacts,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    lastOver,
    previousOver,
    highestScorer,
    highestWicketTaker,
    totalBallsRecorded,
    recentBalls,
  };
}

function buildAskMatchPrompt(facts: MatchFacts, question: string): string {
  return [
    'You are a knowledgeable cricket analyst for Krikbuzz Live.',
    'Classify the Question into one of two categories and answer accordingly:',
    'Category A — THIS SPECIFIC LIVE MATCH (asking about the current match score, wickets, overs, run rate, target, balls left, top scorer in this match, recent deliveries in this match, or unrecorded facts about this specific match such as pitch report, weather, or crowd):',
    '  - Answer concisely using ONLY the verified JSON Facts below. Never invent match numbers or match events.',
    '  - If that specific match fact is null or missing from Facts, set "answerable": false.',
    'Category B — GENERAL OR OUTSIDE-MATCH CRICKET (asking about cricket rules, formats, terminology, ODI/Test/T20I career records, highest individual/career scores in ODI/Test/T20I, player career stats, ICC tournaments, or cricket history):',
    '  - ALWAYS answer accurately and concisely using your cricket knowledge with "answerable": true. Do NOT refuse Category B questions just because they are outside this match.',
    '  - If a Category B question is slightly broad (e.g. "highest scorer in ODI"), briefly cover both the highest individual score and most career runs.',
    'Respond with raw JSON only (no markdown fences): {"answerable": boolean, "answer": string}.',
    `Facts: ${JSON.stringify(facts)}`,
    `Question: ${JSON.stringify(question)}`,
  ].join('\n');
}

const inFlightAskRequests = new Map<string, Promise<AskMatchResponse>>();

export async function askMatchQuestion(
  matchId: string,
  question: string,
  aiProvider?: AiProvider,
  aiControlService: AiControlService = sharedAiControlService,
): Promise<AskMatchResponse> {
  const settings = await aiControlService.getSettings();
  if (!settings.masterEnabled || !settings.askMatchEnabled) {
    throw new AppError(503, 'Ask Match Q&A is currently disabled');
  }

  const dedupeKey = `${matchId}:${question.trim().toLowerCase()}`;
  const existing = inFlightAskRequests.get(dedupeKey);
  if (existing && !aiProvider) {
    return existing;
  }

  const run = async (): Promise<AskMatchResponse> => {
    const facts = await buildMatchFacts(matchId);
    const provider = aiProvider ?? createDefaultAiProvider();
    const raw = await provider.generateText({
      prompt: buildAskMatchPrompt(facts, question),
      temperature: 0,
      responseMimeType: 'application/json',
      timeoutMs: 8000,
      feature: 'ASK_MATCH',
      provider: settings.askMatchProvider,
      model: settings.askMatchModel,
      matchId,
    });

    let parsed: unknown;
    try {
      const cleaned = raw
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsed = JSON.parse(cleaned);
    } catch {
      throw new AppError(503, 'Match Q&A service returned an invalid response');
    }

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { answerable?: unknown }).answerable !== 'boolean' ||
      typeof (parsed as { answer?: unknown }).answer !== 'string'
    ) {
      throw new AppError(503, 'Match Q&A service returned an invalid response');
    }

    const result = parsed as { answerable: boolean; answer: string };
    if (!result.answerable || result.answer.trim().length === 0) {
      return {
        answer:
          result.answer.trim().length > 0
            ? result.answer.trim()
            : UNAVAILABLE_ANSWER,
      };
    }

    return { answer: result.answer.trim() };
  };

  const promise = run().finally(() => {
    inFlightAskRequests.delete(dedupeKey);
  });

  if (!aiProvider) {
    inFlightAskRequests.set(dedupeKey, promise);
  }

  return promise;
}
