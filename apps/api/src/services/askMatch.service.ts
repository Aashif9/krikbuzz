import type { AskMatchResponse } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import { createDefaultAiProvider, type AiProvider } from './aiProvider.service';
import { calculateRunRate, formatOvers } from './cricketScoring.service';

const UNSUPPORTED_TOPIC_PATTERN =
  /\b(weather|rain|pitch|venue|stadium|umpire|toss|captain|batsman|batter|bowler|player|lineup|squad|who is batting|who is bowling|predict|who will win)\b/i;

const UNAVAILABLE_ANSWER =
  'I can only answer questions using the match facts stored here (teams, status, innings, runs, wickets, overs, run rate, and recent deliveries). That information is not available in the match record.';

interface MatchFacts {
  matchId: string;
  team1: string;
  team2: string;
  status: string;
  currentInnings: number;
  innings: Array<{
    inningsNumber: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
  }>;
  target: number | null;
  runsNeeded: number | null;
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

  const [totalBallsRecorded, recentBallsDesc] = await Promise.all([
    prisma.ball.count({ where: { matchId } }),
    prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'desc' },
      take: 12,
    }),
  ]);

  const inningsFacts = match.innings.map((inn) => ({
    inningsNumber: inn.inningsNumber,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: formatOvers(inn.legalBalls),
    runRate: calculateRunRate(inn.runs, inn.legalBalls),
  }));

  const firstInnings = inningsFacts.find((inn) => inn.inningsNumber === 1);
  const secondInnings = inningsFacts.find((inn) => inn.inningsNumber === 2);
  const target =
    match.currentInnings === 2 && firstInnings ? firstInnings.runs + 1 : null;
  const runsNeeded =
    target !== null && secondInnings
      ? Math.max(0, target - secondInnings.runs)
      : null;

  return {
    matchId: match.id,
    team1: match.team1,
    team2: match.team2,
    status: match.status,
    currentInnings: match.currentInnings,
    innings: inningsFacts,
    target,
    runsNeeded,
    totalBallsRecorded,
    recentBalls: recentBallsDesc.reverse().map((b) => ({
      seq: b.seq,
      innings: b.innings,
      over: b.over,
      ball: b.ball,
      runs: b.runs,
      extras: b.extras,
      extraType: b.extraType,
      wicket: b.wicket,
    })),
  };
}

function buildAskMatchPrompt(facts: MatchFacts, question: string): string {
  return [
    'You are a cricket match assistant for Krikbuzz Live.',
    'Answer the user question using ONLY the verified JSON facts below.',
    'Do not calculate or guess new statistics beyond the provided numbers, and do not use external cricket knowledge.',
    'If the question asks about anything not present in the facts (such as player names, weather, venue, toss, or future predictions), set "answerable" to false.',
    'Respond with JSON only: {"answerable": boolean, "answer": string}.',
    `Facts: ${JSON.stringify(facts)}`,
    `Question: ${JSON.stringify(question)}`,
  ].join('\n');
}

export async function askMatchQuestion(
  matchId: string,
  question: string,
  aiProvider?: AiProvider,
): Promise<AskMatchResponse> {
  const facts = await buildMatchFacts(matchId);

  if (UNSUPPORTED_TOPIC_PATTERN.test(question)) {
    return { answer: UNAVAILABLE_ANSWER };
  }

  const provider = aiProvider ?? createDefaultAiProvider();
  const raw = await provider.generateText({
    prompt: buildAskMatchPrompt(facts, question),
    temperature: 0,
    responseMimeType: 'application/json',
    timeoutMs: 5000,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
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
    return { answer: UNAVAILABLE_ANSWER };
  }

  return { answer: result.answer.trim() };
}
