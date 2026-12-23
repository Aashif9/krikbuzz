import { MatchStatus, Prisma, type Player, type PlayerRole, type Team } from '@prisma/client';
import type {
  AssignMatchTeamsRequest,
  CreatePlayerRequest,
  CreateTeamRequest,
  MatchDto,
  MatchPlayerDto,
  MatchSquadResponse,
  PlayerDto,
  TeamDto,
  UpdateMatchSquadRequest,
  UpdatePlayerRequest,
  UpdateTeamRequest,
} from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { toMatchDto } from './cricketScoring.service';
import { AppError } from '../utils/errors';

export function toTeamDto(team: Team): TeamDto {
  return {
    id: team.id,
    name: team.name,
    shortName: team.shortName,
    country: team.country,
    logoUrl: team.logoUrl,
    createdAt: team.createdAt.toISOString(),
    updatedAt: team.updatedAt.toISOString(),
  };
}

export function toPlayerDto(player: Player): PlayerDto {
  return {
    id: player.id,
    teamId: player.teamId,
    fullName: player.fullName,
    shortName: player.shortName,
    role: player.role,
    battingStyle: player.battingStyle,
    bowlingStyle: player.bowlingStyle,
    createdAt: player.createdAt.toISOString(),
    updatedAt: player.updatedAt.toISOString(),
  };
}

function handlePrismaConstraintError(error: unknown, conflictMessage: string): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw new AppError(409, conflictMessage);
  }
  throw error;
}

export async function createTeam(input: CreateTeamRequest): Promise<TeamDto> {
  try {
    const team = await prisma.team.create({
      data: {
        name: input.name,
        shortName: input.shortName.toUpperCase(),
        country: input.country,
        logoUrl: input.logoUrl ?? null,
      },
    });
    return toTeamDto(team);
  } catch (error) {
    handlePrismaConstraintError(
      error,
      'A team with this name or short name already exists',
    );
  }
}

export async function listTeams(): Promise<TeamDto[]> {
  const teams = await prisma.team.findMany({
    orderBy: { name: 'asc' },
  });
  return teams.map(toTeamDto);
}

export async function getTeamById(teamId: string): Promise<TeamDto> {
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team) {
    throw new AppError(404, 'Team not found');
  }
  return toTeamDto(team);
}

export async function updateTeam(
  teamId: string,
  input: UpdateTeamRequest,
): Promise<TeamDto> {
  const existing = await prisma.team.findUnique({ where: { id: teamId } });
  if (!existing) {
    throw new AppError(404, 'Team not found');
  }

  try {
    const updated = await prisma.team.update({
      where: { id: teamId },
      data: {
        name: input.name ?? existing.name,
        shortName: input.shortName
          ? input.shortName.toUpperCase()
          : existing.shortName,
        country: input.country ?? existing.country,
        logoUrl:
          input.logoUrl !== undefined ? input.logoUrl : existing.logoUrl,
      },
    });
    return toTeamDto(updated);
  } catch (error) {
    handlePrismaConstraintError(
      error,
      'A team with this name or short name already exists',
    );
  }
}

export async function deleteTeam(teamId: string): Promise<void> {
  const existing = await prisma.team.findUnique({ where: { id: teamId } });
  if (!existing) {
    throw new AppError(404, 'Team not found');
  }

  const [playerCount, matchCount, matchPlayerCount] = await Promise.all([
    prisma.player.count({ where: { teamId } }),
    prisma.match.count({
      where: { OR: [{ team1Id: teamId }, { team2Id: teamId }] },
    }),
    prisma.matchPlayer.count({ where: { teamId } }),
  ]);

  if (playerCount > 0 || matchCount > 0 || matchPlayerCount > 0) {
    throw new AppError(
      409,
      'Cannot delete team that has players or match references',
    );
  }

  await prisma.team.delete({ where: { id: teamId } });
}

export async function createPlayer(
  teamId: string,
  input: CreatePlayerRequest,
): Promise<PlayerDto> {
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team) {
    throw new AppError(404, 'Team not found');
  }

  const player = await prisma.player.create({
    data: {
      teamId,
      fullName: input.fullName,
      shortName: input.shortName ?? null,
      role: input.role as PlayerRole,
      battingStyle: input.battingStyle ?? null,
      bowlingStyle: input.bowlingStyle ?? null,
    },
  });

  return toPlayerDto(player);
}

export async function listPlayersByTeam(teamId: string): Promise<PlayerDto[]> {
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team) {
    throw new AppError(404, 'Team not found');
  }

  const players = await prisma.player.findMany({
    where: { teamId },
    orderBy: { fullName: 'asc' },
  });
  return players.map(toPlayerDto);
}

export async function getPlayerById(playerId: string): Promise<PlayerDto> {
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) {
    throw new AppError(404, 'Player not found');
  }
  return toPlayerDto(player);
}

export async function updatePlayer(
  playerId: string,
  input: UpdatePlayerRequest,
): Promise<PlayerDto> {
  const existing = await prisma.player.findUnique({ where: { id: playerId } });
  if (!existing) {
    throw new AppError(404, 'Player not found');
  }

  const updated = await prisma.player.update({
    where: { id: playerId },
    data: {
      fullName: input.fullName ?? existing.fullName,
      shortName:
        input.shortName !== undefined ? input.shortName : existing.shortName,
      role: (input.role as PlayerRole | undefined) ?? existing.role,
      battingStyle:
        input.battingStyle !== undefined
          ? input.battingStyle
          : existing.battingStyle,
      bowlingStyle:
        input.bowlingStyle !== undefined
          ? input.bowlingStyle
          : existing.bowlingStyle,
    },
  });

  return toPlayerDto(updated);
}

export async function deletePlayer(playerId: string): Promise<void> {
  const existing = await prisma.player.findUnique({ where: { id: playerId } });
  if (!existing) {
    throw new AppError(404, 'Player not found');
  }

  const [matchPlayerCount, ballCount, inningsCount] = await Promise.all([
    prisma.matchPlayer.count({ where: { playerId } }),
    prisma.ball.count({
      where: {
        OR: [
          { strikerId: playerId },
          { nonStrikerId: playerId },
          { bowlerId: playerId },
          { dismissedPlayerId: playerId },
          { fielderId: playerId },
        ],
      },
    }),
    prisma.innings.count({
      where: {
        OR: [
          { strikerId: playerId },
          { nonStrikerId: playerId },
          { bowlerId: playerId },
        ],
      },
    }),
  ]);

  if (matchPlayerCount > 0 || ballCount > 0 || inningsCount > 0) {
    throw new AppError(
      409,
      'Cannot delete player referenced by match squads or ball history',
    );
  }

  await prisma.player.delete({ where: { id: playerId } });
}

export async function assignMatchTeams(
  matchId: string,
  input: AssignMatchTeamsRequest,
): Promise<MatchDto> {
  if (input.team1Id === input.team2Id) {
    throw new AppError(400, 'Team 1 and Team 2 must be different teams');
  }

  return prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.status !== MatchStatus.UPCOMING) {
      throw new AppError(
        409,
        'Cannot reassign teams after the match has started',
      );
    }

    const [team1, team2] = await Promise.all([
      tx.team.findUnique({ where: { id: input.team1Id } }),
      tx.team.findUnique({ where: { id: input.team2Id } }),
    ]);

    if (!team1 || !team2) {
      throw new AppError(404, 'One or both teams were not found');
    }

    if (match.team1Id !== team1.id || match.team2Id !== team2.id) {
      await tx.matchPlayer.deleteMany({ where: { matchId } });
    }

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        team1Id: team1.id,
        team2Id: team2.id,
        team1: team1.name,
        team2: team2.name,
      },
      include: {
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });

    return toMatchDto(updated, updated.innings);
  });
}

export async function getMatchSquad(matchId: string): Promise<MatchSquadResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: { orderBy: { inningsNumber: 'asc' } },
      matchPlayers: {
        include: { player: true },
        orderBy: [{ battingOrder: 'asc' }, { createdAt: 'asc' }],
      },
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const mapEntry = (mp: (typeof match.matchPlayers)[number]): MatchPlayerDto => ({
    id: mp.id,
    matchId: mp.matchId,
    playerId: mp.playerId,
    teamId: mp.teamId,
    isPlaying: mp.isPlaying,
    isCaptain: mp.isCaptain,
    isWicketKeeper: mp.isWicketKeeper,
    battingOrder: mp.battingOrder,
    player: toPlayerDto(mp.player),
  });

  return {
    match: toMatchDto(match, match.innings),
    team1Players: match.matchPlayers
      .filter((mp) => mp.teamId === match.team1Id)
      .map(mapEntry),
    team2Players: match.matchPlayers
      .filter((mp) => mp.teamId === match.team2Id)
      .map(mapEntry),
  };
}

export async function updateMatchSquad(
  matchId: string,
  input: UpdateMatchSquadRequest,
): Promise<MatchSquadResponse> {
  await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.status !== MatchStatus.UPCOMING) {
      throw new AppError(
        409,
        'Cannot modify match squad once the match has started',
      );
    }
    if (!match.team1Id || !match.team2Id) {
      throw new AppError(
        409,
        'Participating teams must be assigned before registering a squad',
      );
    }

    const seenPlayerIds = new Set<string>();
    const playingCountByTeam = new Map<string, number>();

    for (const entry of input.players) {
      if (seenPlayerIds.has(entry.playerId)) {
        throw new AppError(400, 'A player cannot appear twice in the same match');
      }
      seenPlayerIds.add(entry.playerId);

      if (entry.teamId !== match.team1Id && entry.teamId !== match.team2Id) {
        throw new AppError(
          400,
          'Players must belong to one of the participating teams',
        );
      }

      if (entry.isPlaying) {
        const count = (playingCountByTeam.get(entry.teamId) ?? 0) + 1;
        if (count > 11) {
          throw new AppError(
            400,
            'Each team can have at most 11 players in its Playing XI',
          );
        }
        playingCountByTeam.set(entry.teamId, count);
      }
    }

    if (input.players.length > 0) {
      const dbPlayers = await tx.player.findMany({
        where: { id: { in: Array.from(seenPlayerIds) } },
        select: { id: true, teamId: true },
      });

      const playerTeamMap = new Map(dbPlayers.map((p) => [p.id, p.teamId]));
      for (const entry of input.players) {
        const actualTeamId = playerTeamMap.get(entry.playerId);
        if (!actualTeamId) {
          throw new AppError(404, `Player ${entry.playerId} not found`);
        }
        if (actualTeamId !== entry.teamId) {
          throw new AppError(
            400,
            `Player ${entry.playerId} does not belong to team ${entry.teamId}`,
          );
        }
      }
    }

    await tx.matchPlayer.deleteMany({ where: { matchId } });

    if (input.players.length > 0) {
      await tx.matchPlayer.createMany({
        data: input.players.map((entry) => ({
          matchId,
          playerId: entry.playerId,
          teamId: entry.teamId,
          isPlaying: entry.isPlaying,
          isCaptain: entry.isCaptain ?? false,
          isWicketKeeper: entry.isWicketKeeper ?? false,
          battingOrder: entry.battingOrder ?? null,
        })),
      });
    }
  });

  return getMatchSquad(matchId);
}
