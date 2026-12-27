import { PlayerRole, Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import type { DeliveryOutcome } from './cricketScoring.service';

interface SeedPlayerSpec {
  fullName: string;
  shortName: string;
  role: PlayerRole;
  isCaptain?: boolean;
  isWicketKeeper?: boolean;
}

const INDIA_XI: readonly SeedPlayerSpec[] = [
  { fullName: 'Suryakumar Yadav', shortName: 'S. Yadav', role: PlayerRole.BATTER, isCaptain: true },
  { fullName: 'Shubman Gill', shortName: 'S. Gill', role: PlayerRole.BATTER },
  { fullName: 'Rishabh Pant', shortName: 'R. Pant', role: PlayerRole.WICKET_KEEPER, isWicketKeeper: true },
  { fullName: 'Virat Kohli', shortName: 'V. Kohli', role: PlayerRole.BATTER },
  { fullName: 'Hardik Pandya', shortName: 'H. Pandya', role: PlayerRole.ALL_ROUNDER },
  { fullName: 'Axar Patel', shortName: 'A. Patel', role: PlayerRole.ALL_ROUNDER },
  { fullName: 'Ravindra Jadeja', shortName: 'R. Jadeja', role: PlayerRole.ALL_ROUNDER },
  { fullName: 'Kuldeep Yadav', shortName: 'K. Yadav', role: PlayerRole.BOWLER },
  { fullName: 'Arshdeep Singh', shortName: 'A. Singh', role: PlayerRole.BOWLER },
  { fullName: 'Jasprit Bumrah', shortName: 'J. Bumrah', role: PlayerRole.BOWLER },
  { fullName: 'Mohammed Siraj', shortName: 'M. Siraj', role: PlayerRole.BOWLER },
];

const AUSTRALIA_XI: readonly SeedPlayerSpec[] = [
  { fullName: 'Travis Head', shortName: 'T. Head', role: PlayerRole.BATTER },
  { fullName: 'Matthew Short', shortName: 'M. Short', role: PlayerRole.BATTER },
  { fullName: 'Mitchell Marsh', shortName: 'M. Marsh', role: PlayerRole.ALL_ROUNDER, isCaptain: true },
  { fullName: 'Josh Inglis', shortName: 'J. Inglis', role: PlayerRole.WICKET_KEEPER, isWicketKeeper: true },
  { fullName: 'Glenn Maxwell', shortName: 'G. Maxwell', role: PlayerRole.ALL_ROUNDER },
  { fullName: 'Marcus Stoinis', shortName: 'M. Stoinis', role: PlayerRole.ALL_ROUNDER },
  { fullName: 'Tim David', shortName: 'T. David', role: PlayerRole.BATTER },
  { fullName: 'Pat Cummins', shortName: 'P. Cummins', role: PlayerRole.BOWLER },
  { fullName: 'Mitchell Starc', shortName: 'M. Starc', role: PlayerRole.BOWLER },
  { fullName: 'Adam Zampa', shortName: 'A. Zampa', role: PlayerRole.BOWLER },
  { fullName: 'Josh Hazlewood', shortName: 'J. Hazlewood', role: PlayerRole.BOWLER },
];

const DISMISSAL_TYPES = ['caught', 'bowled', 'lbw', 'caught'] as const;

async function upsertTeamWithPlayers(
  name: string,
  shortName: string,
  country: string,
  specs: readonly SeedPlayerSpec[],
): Promise<{ teamId: string; playerIds: string[] }> {
  const defaultLogoUrl = `/api/flags/${encodeURIComponent(country.toLowerCase())}/image`;
  const existingTeam = await prisma.team.findFirst({
    where: { OR: [{ name }, { shortName }] },
  });

  const team = existingTeam
    ? existingTeam.logoUrl
      ? existingTeam
      : await prisma.team.update({
          where: { id: existingTeam.id },
          data: { logoUrl: defaultLogoUrl },
        })
    : await prisma.team.create({
        data: { name, shortName, country, logoUrl: defaultLogoUrl },
      });

  const existingPlayers = await prisma.player.findMany({
    where: { teamId: team.id },
  });
  const byName = new Map(existingPlayers.map((p) => [p.fullName, p.id]));

  const playerIds: string[] = [];
  for (const spec of specs) {
    let playerId = byName.get(spec.fullName);
    if (!playerId) {
      const created = await prisma.player.create({
        data: {
          teamId: team.id,
          fullName: spec.fullName,
          shortName: spec.shortName,
          role: spec.role,
        },
      });
      playerId = created.id;
    }
    playerIds.push(playerId);
  }

  return { teamId: team.id, playerIds };
}

export async function ensureDemoSquads(matchId: string): Promise<void> {
  try {
    const [india, australia] = await Promise.all([
      upsertTeamWithPlayers('India', 'IND', 'India', INDIA_XI),
      upsertTeamWithPlayers('Australia', 'AUS', 'Australia', AUSTRALIA_XI),
    ]);

    await prisma.match.update({
      where: { id: matchId },
      data: {
        team1Id: india.teamId,
        team2Id: australia.teamId,
      },
    });

    const existingSquadCount = await prisma.matchPlayer.count({
      where: { matchId },
    });

    if (existingSquadCount === 0) {
      const squadRows = [
        ...INDIA_XI.map((spec, idx) => ({
          matchId,
          teamId: india.teamId,
          playerId: india.playerIds[idx]!,
          isPlaying: true,
          isCaptain: Boolean(spec.isCaptain),
          isWicketKeeper: Boolean(spec.isWicketKeeper),
          battingOrder: idx + 1,
        })),
        ...AUSTRALIA_XI.map((spec, idx) => ({
          matchId,
          teamId: australia.teamId,
          playerId: australia.playerIds[idx]!,
          isPlaying: true,
          isCaptain: Boolean(spec.isCaptain),
          isWicketKeeper: Boolean(spec.isWicketKeeper),
          battingOrder: idx + 1,
        })),
      ];

      await prisma.matchPlayer.createMany({
        data: squadRows,
        skipDuplicates: true,
      });
    }

    const inn1 = await prisma.innings.findUnique({
      where: {
        matchId_inningsNumber: { matchId, inningsNumber: 1 },
      },
    });

    if (inn1 && !inn1.strikerId) {
      await prisma.innings.update({
        where: { id: inn1.id },
        data: {
          strikerId: india.playerIds[0]!,
          nonStrikerId: india.playerIds[1]!,
          bowlerId: australia.playerIds[8]!,
          strikerName: INDIA_XI[0]!.shortName,
          nonStrikerName: INDIA_XI[1]!.shortName,
          bowlerName: AUSTRALIA_XI[8]!.shortName,
        },
      });
    }
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return;
    }
    throw error;
  }
}

export async function resolveSimulatedPlayerOutcome(
  matchId: string,
  outcome: DeliveryOutcome,
): Promise<DeliveryOutcome> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { currentInnings: true, team1Id: true, team2Id: true },
  });

  if (!match?.team1Id || !match?.team2Id) {
    return outcome;
  }

  const squad = await prisma.matchPlayer.findMany({
    where: { matchId, isPlaying: true },
    include: { player: true },
    orderBy: [{ battingOrder: 'asc' }],
  });

  if (squad.length === 0) {
    return outcome;
  }

  const battingTeamId =
    match.currentInnings === 1 ? match.team1Id : match.team2Id;
  const bowlingTeamId =
    match.currentInnings === 1 ? match.team2Id : match.team1Id;

  const batters = squad.filter((mp) => mp.teamId === battingTeamId);
  const bowlers = squad.filter(
    (mp) =>
      mp.teamId === bowlingTeamId &&
      (mp.player.role === PlayerRole.BOWLER ||
        mp.player.role === PlayerRole.ALL_ROUNDER),
  );
  const bowlingPool =
    bowlers.length > 0
      ? bowlers
      : squad.filter((mp) => mp.teamId === bowlingTeamId);

  if (batters.length < 2 || bowlingPool.length === 0) {
    return outcome;
  }

  const [currentInnings, inningsBalls] = await Promise.all([
    prisma.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: match.currentInnings,
        },
      },
    }),
    prisma.ball.findMany({
      where: { matchId, innings: match.currentInnings },
      orderBy: { seq: 'asc' },
      select: {
        strikerId: true,
        nonStrikerId: true,
        dismissedPlayerId: true,
        bowlerId: true,
      },
    }),
  ]);

  const usedBatterIds = new Set<string>();
  for (const b of inningsBalls) {
    if (b.strikerId) usedBatterIds.add(b.strikerId);
    if (b.nonStrikerId) usedBatterIds.add(b.nonStrikerId);
    if (b.dismissedPlayerId) usedBatterIds.add(b.dismissedPlayerId);
  }

  const strikerId = currentInnings?.strikerId ?? batters[0]!.playerId;
  const nonStrikerId = currentInnings?.nonStrikerId ?? batters[1]!.playerId;
  usedBatterIds.add(strikerId);
  usedBatterIds.add(nonStrikerId);

  let bowlerId = currentInnings?.bowlerId ?? null;
  if (!bowlerId) {
    const lastBowlerId =
      inningsBalls.length > 0
        ? inningsBalls[inningsBalls.length - 1]!.bowlerId
        : null;
    const overIndex = Math.floor((currentInnings?.legalBalls ?? 0) / 6);
    const candidate =
      bowlingPool.find(
        (mp, idx) =>
          idx >= overIndex % bowlingPool.length && mp.playerId !== lastBowlerId,
      ) ??
      bowlingPool.find((mp) => mp.playerId !== lastBowlerId) ??
      bowlingPool[0]!;
    bowlerId = candidate.playerId;
  }

  const playerMap = new Map(squad.map((mp) => [mp.playerId, mp.player]));
  const striker = playerMap.get(strikerId);
  const nonStriker = playerMap.get(nonStrikerId);
  const bowler = playerMap.get(bowlerId);

  let nextBatterId: string | null = null;
  let nextBatterName: string | null = null;
  let dismissalType: string | null = null;

  if (outcome.wicket) {
    const nextBatter = batters.find((mp) => !usedBatterIds.has(mp.playerId));
    if (nextBatter) {
      nextBatterId = nextBatter.playerId;
      nextBatterName = nextBatter.player.shortName;
    }
    dismissalType =
      DISMISSAL_TYPES[inningsBalls.length % DISMISSAL_TYPES.length]!;
  }

  return {
    ...outcome,
    strikerId,
    nonStrikerId,
    bowlerId,
    strikerName: striker?.shortName ?? null,
    nonStrikerName: nonStriker?.shortName ?? null,
    bowlerName: bowler?.shortName ?? null,
    dismissedPlayerId: outcome.wicket ? strikerId : null,
    dismissalType,
    nextBatterId,
    nextBatterName,
  };
}
