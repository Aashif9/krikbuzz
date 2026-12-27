import { ExtraType, type Ball, type Match, type MatchPlayer, type Player } from '@prisma/client';
import type {
  BattingScorecardRowDto,
  BowlingScorecardRowDto,
  FallOfWicketDto,
  MatchScorecardResponse,
  ScorecardInningsDto,
} from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import {
  calculateRunRate,
  formatOvers,
  isLegalDelivery,
  toMatchDto,
} from './cricketScoring.service';
import { toTeamDto } from './teamPlayer.service';
import { AppError } from '../utils/errors';

function isRunOutDismissal(dismissalType: string | null): boolean {
  if (!dismissalType) return false;
  return dismissalType.toLowerCase().includes('run out');
}

export function resolveInningsTeams(
  match: Match,
  inningsNumber: number,
): {
  battingTeam: string;
  bowlingTeam: string;
  battingTeamId: string | null;
  bowlingTeamId: string | null;
} {
  let team1BatsFirst = true;
  if (match.tossWinner && match.tossDecision) {
    const team1WonToss =
      match.tossWinner.toLowerCase() === match.team1.toLowerCase();
    team1BatsFirst =
      (team1WonToss && match.tossDecision === 'BAT') ||
      (!team1WonToss && match.tossDecision === 'BOWL');
  }

  const team1IsBatting =
    inningsNumber === 1 ? team1BatsFirst : !team1BatsFirst;

  return team1IsBatting
    ? {
        battingTeam: match.team1,
        bowlingTeam: match.team2,
        battingTeamId: match.team1Id,
        bowlingTeamId: match.team2Id,
      }
    : {
        battingTeam: match.team2,
        bowlingTeam: match.team1,
        battingTeamId: match.team2Id,
        bowlingTeamId: match.team1Id,
      };
}

function buildInningsScorecard(
  match: Match,
  innings: {
    inningsNumber: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    strikerId: string | null;
    nonStrikerId: string | null;
    bowlerId: string | null;
    strikerName: string | null;
    nonStrikerName: string | null;
    bowlerName: string | null;
  },
  inningsBalls: Ball[],
  matchPlayers: Array<MatchPlayer & { player: Player }>,
  playerNamesById: Map<string, string>,
): ScorecardInningsDto {
  const { battingTeam, bowlingTeam, battingTeamId } = resolveInningsTeams(
    match,
    innings.inningsNumber,
  );

  const battingMap = new Map<
    string,
    {
      playerId: string;
      playerName: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      isOut: boolean;
      dismissalText: string;
      order: number;
    }
  >();

  const bowlingMap = new Map<
    string,
    {
      playerId: string;
      playerName: string;
      legalBalls: number;
      runsConceded: number;
      wickets: number;
      wides: number;
      noBalls: number;
      order: number;
      overStats: Map<number, { legalBalls: number; runsConceded: number }>;
    }
  >();

  const extrasBreakdown = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  const fallOfWickets: FallOfWicketDto[] = [];
  let cumulativeScore = 0;
  let wicketCounter = 0;
  let batOrderCounter = 0;
  let bowlOrderCounter = 0;

  const ensureBatter = (playerId: string, fallbackName?: string | null) => {
    let entry = battingMap.get(playerId);
    if (!entry) {
      batOrderCounter += 1;
      entry = {
        playerId,
        playerName:
          playerNamesById.get(playerId) ?? fallbackName ?? 'Unknown Batter',
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissalText: 'not out',
        order: batOrderCounter,
      };
      battingMap.set(playerId, entry);
    }
    return entry;
  };

  const ensureBowler = (playerId: string, fallbackName?: string | null) => {
    let entry = bowlingMap.get(playerId);
    if (!entry) {
      bowlOrderCounter += 1;
      entry = {
        playerId,
        playerName:
          playerNamesById.get(playerId) ?? fallbackName ?? 'Unknown Bowler',
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        order: bowlOrderCounter,
        overStats: new Map(),
      };
      bowlingMap.set(playerId, entry);
    }
    return entry;
  };

  for (const ball of inningsBalls) {
    cumulativeScore += ball.runs + ball.extras;
    extrasBreakdown.total += ball.extras;

    if (ball.extraType === ExtraType.WIDE) {
      extrasBreakdown.wides += ball.extras;
    } else if (ball.extraType === ExtraType.NO_BALL) {
      extrasBreakdown.noBalls += ball.extras;
    } else if (ball.extraType === ExtraType.BYE) {
      extrasBreakdown.byes += ball.extras;
    } else if (ball.extraType === ExtraType.LEG_BYE) {
      extrasBreakdown.legByes += ball.extras;
    }

    const strikerKey = ball.strikerId ?? (ball.strikerName ? `name:${ball.strikerName}` : null);
    if (strikerKey) {
      const batter = ensureBatter(strikerKey, ball.strikerName);
      batter.runs += ball.runs;
      if (ball.extraType !== ExtraType.WIDE) {
        batter.balls += 1;
      }
      if (ball.runs === 4) {
        batter.fours += 1;
      } else if (ball.runs === 6) {
        batter.sixes += 1;
      }
    }

    const nonStrikerKey =
      ball.nonStrikerId ??
      (ball.nonStrikerName ? `name:${ball.nonStrikerName}` : null);
    if (nonStrikerKey) {
      ensureBatter(nonStrikerKey, ball.nonStrikerName);
    }

    const bowlerKey = ball.bowlerId ?? (ball.bowlerName ? `name:${ball.bowlerName}` : null);
    if (bowlerKey) {
      const bowler = ensureBowler(bowlerKey, ball.bowlerName);
      const legal = isLegalDelivery(ball.extraType);
      if (legal) {
        bowler.legalBalls += 1;
      }
      if (ball.extraType === ExtraType.WIDE) {
        bowler.wides += 1;
      } else if (ball.extraType === ExtraType.NO_BALL) {
        bowler.noBalls += 1;
      }

      // Byes and leg-byes are not charged to the bowler's runs conceded.
      const bowlerRunsOnBall =
        ball.runs +
        (ball.extraType === ExtraType.WIDE || ball.extraType === ExtraType.NO_BALL
          ? ball.extras
          : 0);
      bowler.runsConceded += bowlerRunsOnBall;

      const overEntry = bowler.overStats.get(ball.over) ?? {
        legalBalls: 0,
        runsConceded: 0,
      };
      if (legal) {
        overEntry.legalBalls += 1;
      }
      overEntry.runsConceded += bowlerRunsOnBall;
      bowler.overStats.set(ball.over, overEntry);

      if (ball.wicket && !isRunOutDismissal(ball.dismissalType)) {
        bowler.wickets += 1;
      }
    }

    if (ball.wicket) {
      wicketCounter += 1;
      const dismissedId = ball.dismissedPlayerId ?? ball.strikerId;
      const dismissedKey =
        dismissedId ?? (ball.strikerName ? `name:${ball.strikerName}` : null);
      const dismissedName = dismissedId
        ? (playerNamesById.get(dismissedId) ?? ball.strikerName ?? 'Batter')
        : (ball.strikerName ?? 'Batter');

      if (dismissedKey) {
        const dismissedBatter = ensureBatter(dismissedKey, dismissedName);
        dismissedBatter.isOut = true;
        const bowlerDisplay = ball.bowlerId
          ? (playerNamesById.get(ball.bowlerId) ?? ball.bowlerName)
          : ball.bowlerName;
        const dismissalLabel = ball.dismissalType ?? 'out';
        dismissedBatter.dismissalText =
          !isRunOutDismissal(ball.dismissalType) && bowlerDisplay
            ? `${dismissalLabel} • b ${bowlerDisplay}`
            : dismissalLabel;
      }

      fallOfWickets.push({
        wicketNumber: wicketCounter,
        score: cumulativeScore,
        over: `${ball.over - 1}.${ball.ball}`,
        playerId: dismissedId ?? null,
        playerName: dismissedName,
      });
    }
  }

  // Ensure active batters/bowler appear even before facing/bowling a delivery.
  const activeStrikerKey =
    innings.strikerId ??
    (innings.strikerName ? `name:${innings.strikerName}` : null);
  if (activeStrikerKey) {
    ensureBatter(activeStrikerKey, innings.strikerName);
  }
  const activeNonStrikerKey =
    innings.nonStrikerId ??
    (innings.nonStrikerName ? `name:${innings.nonStrikerName}` : null);
  if (activeNonStrikerKey) {
    ensureBatter(activeNonStrikerKey, innings.nonStrikerName);
  }
  const activeBowlerKey =
    innings.bowlerId ??
    (innings.bowlerName ? `name:${innings.bowlerName}` : null);
  if (activeBowlerKey) {
    ensureBowler(activeBowlerKey, innings.bowlerName);
  }

  const batting: BattingScorecardRowDto[] = Array.from(battingMap.values())
    .sort((a, b) => a.order - b.order)
    .map((b) => ({
      playerId: b.playerId,
      playerName: b.playerName,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate:
        b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(2)) : 0,
      isOut: b.isOut,
      dismissalText: b.dismissalText,
      isStriker: activeStrikerKey === b.playerId,
      isNonStriker: activeNonStrikerKey === b.playerId,
    }));

  const bowling: BowlingScorecardRowDto[] = Array.from(bowlingMap.values())
    .sort((a, b) => a.order - b.order)
    .map((b) => {
      let maidens = 0;
      for (const overStat of b.overStats.values()) {
        if (overStat.legalBalls >= 6 && overStat.runsConceded === 0) {
          maidens += 1;
        }
      }

      return {
        playerId: b.playerId,
        playerName: b.playerName,
        legalBalls: b.legalBalls,
        overs: formatOvers(b.legalBalls),
        maidens,
        runsConceded: b.runsConceded,
        wickets: b.wickets,
        economy: calculateRunRate(b.runsConceded, b.legalBalls),
        wides: b.wides,
        noBalls: b.noBalls,
        isCurrentBowler: activeBowlerKey === b.playerId,
      };
    });

  const yetToBat = battingTeamId
    ? matchPlayers
        .filter(
          (mp) =>
            mp.teamId === battingTeamId &&
            mp.isPlaying &&
            !battingMap.has(mp.playerId),
        )
        .map((mp) => ({
          playerId: mp.playerId,
          playerName: mp.player.fullName,
        }))
    : [];

  return {
    inningsNumber: innings.inningsNumber,
    battingTeam,
    bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.runs, innings.legalBalls),
    extras: extrasBreakdown,
    batting,
    bowling,
    fallOfWickets,
    strikerId: innings.strikerId,
    nonStrikerId: innings.nonStrikerId,
    bowlerId: innings.bowlerId,
    yetToBat,
  };
}

export async function getMatchScorecard(
  matchId: string,
): Promise<MatchScorecardResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      team1Ref: true,
      team2Ref: true,
      innings: { orderBy: { inningsNumber: 'asc' } },
      matchPlayers: {
        include: { player: true },
        orderBy: [{ battingOrder: 'asc' }, { createdAt: 'asc' }],
      },
      balls: { orderBy: { seq: 'desc' }, take: 300 },
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const orderedBalls = [...match.balls].reverse();

  const playerNamesById = new Map<string, string>();
  for (const mp of match.matchPlayers) {
    playerNamesById.set(mp.playerId, mp.player.fullName);
  }

  // Isolate balls to the latest match cycle so multi-cycle simulated matches
  // reset batting, bowling, extras, and fall of wickets cleanly.
  let cycleStartIndex = 0;
  for (let i = 1; i < orderedBalls.length; i += 1) {
    const prev = orderedBalls[i - 1]!;
    const curr = orderedBalls[i]!;
    if (
      curr.innings < prev.innings ||
      (curr.innings === prev.innings && curr.over < prev.over)
    ) {
      cycleStartIndex = i;
    }
  }
  const currentCycleBalls = orderedBalls.slice(cycleStartIndex);

  const inningsScorecards = match.innings.map((inn) => {
    const inningsBalls =
      inn.legalBalls === 0 && inn.runs === 0 && inn.wickets === 0
        ? []
        : currentCycleBalls.filter((b) => b.innings === inn.inningsNumber);

    return buildInningsScorecard(
      match,
      inn,
      inningsBalls,
      match.matchPlayers,
      playerNamesById,
    );
  });

  return {
    match: toMatchDto(match, match.innings),
    team1: match.team1Ref ? toTeamDto(match.team1Ref) : null,
    team2: match.team2Ref ? toTeamDto(match.team2Ref) : null,
    innings: inningsScorecards,
  };
}
