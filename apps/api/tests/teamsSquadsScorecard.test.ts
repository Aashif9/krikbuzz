import bcrypt from 'bcrypt';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';

const TEST_PASSWORD = 'StrongPassword123!';

describe('Teams, Players, Match Squads & Dynamic Scorecard (Phase C)', () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.matchPlayer.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.player.deleteMany();
    await prisma.team.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.ballCommentary.deleteMany();
    await prisma.ball.deleteMany();
    await prisma.matchPlayer.deleteMany();
    await prisma.innings.deleteMany();
    await prisma.match.deleteMany();
    await prisma.player.deleteMany();
    await prisma.team.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  });

  async function createAuthToken(role: Role, email: string): Promise<string> {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    await prisma.user.create({
      data: {
        name: role === Role.ADMIN ? 'Admin Ops' : 'Fan User',
        email,
        passwordHash,
        role,
      },
    });
    const app = createApp();
    const res = await request(app).post('/api/auth/login').send({
      email,
      password: TEST_PASSWORD,
    });
    return res.body.token as string;
  }

  it('manages teams, enforces uniqueness, prevents unsafe deletion, and guards authorization', async () => {
    const app = createApp();
    const fanToken = await createAuthToken(Role.FAN, 'fan-team@example.com');
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-team@example.com');

    await request(app)
      .post('/api/admin/teams')
      .send({ name: 'India', shortName: 'IND', country: 'India' })
      .expect(401);

    await request(app)
      .post('/api/admin/teams')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ name: 'India', shortName: 'IND', country: 'India' })
      .expect(403);

    const createRes = await request(app)
      .post('/api/admin/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'India', shortName: 'ind', country: 'India' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.team.shortName).toBe('IND');
    const teamId = createRes.body.team.id as string;

    const dupRes = await request(app)
      .post('/api/admin/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'India', shortName: 'IND2', country: 'India' });
    expect(dupRes.status).toBe(409);

    const updateRes = await request(app)
      .patch(`/api/admin/teams/${teamId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ country: 'Republic of India' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.team.country).toBe('Republic of India');

    // Add a player so team deletion is blocked
    await request(app)
      .post(`/api/admin/teams/${teamId}/players`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fullName: 'Rohit Sharma', role: 'BATTER' })
      .expect(201);

    const unsafeDel = await request(app)
      .delete(`/api/admin/teams/${teamId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unsafeDel.status).toBe(409);
  });

  it('manages players, validates team ownership, and enforces squad & Playing XI limits', async () => {
    const app = createApp();
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-squad@example.com');

    const t1Res = await request(app)
      .post('/api/admin/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'India', shortName: 'IND', country: 'India' });
    const t2Res = await request(app)
      .post('/api/admin/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Australia', shortName: 'AUS', country: 'Australia' });
    const t3Res = await request(app)
      .post('/api/admin/teams')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'England', shortName: 'ENG', country: 'England' });

    const t1Id = t1Res.body.team.id as string;
    const t2Id = t2Res.body.team.id as string;
    const t3Id = t3Res.body.team.id as string;

    // Invalid team for player creation
    await request(app)
      .post('/api/admin/teams/00000000-0000-0000-0000-000000000000/players')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fullName: 'Ghost', role: 'BATTER' })
      .expect(404);

    // Create 12 players in India and 2 in Australia, 1 in England
    const indPlayers: string[] = [];
    for (let i = 1; i <= 12; i += 1) {
      const p = await request(app)
        .post(`/api/admin/teams/${t1Id}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: `India Player ${i}`, role: 'BATTER' });
      expect(p.status).toBe(201);
      indPlayers.push(p.body.player.id as string);
    }

    const pUpdate = await request(app)
      .patch(`/api/admin/players/${indPlayers[0]}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fullName: 'Rohit Sharma', battingStyle: 'Right-hand bat' });
    expect(pUpdate.status).toBe(200);
    expect(pUpdate.body.player.fullName).toBe('Rohit Sharma');

    const ausP1 = (
      await request(app)
        .post(`/api/admin/teams/${t2Id}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'Pat Cummins', role: 'BOWLER' })
    ).body.player.id as string;

    const engP1 = (
      await request(app)
        .post(`/api/admin/teams/${t3Id}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'Jos Buttler', role: 'WICKET_KEEPER' })
    ).body.player.id as string;

    const matchRes = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        team1: 'Temp 1',
        team2: 'Temp 2',
        format: 'T20',
        venue: 'Wankhede',
        scheduledAt: '2026-12-28T14:00:00.000Z',
      });
    const matchId = matchRes.body.match.id as string;

    // Assign teams
    const assignRes = await request(app)
      .patch(`/api/admin/matches/${matchId}/teams`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ team1Id: t1Id, team2Id: t2Id });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.match.team1).toBe('India');
    expect(assignRes.body.match.team2).toBe('Australia');

    // Reject > 11 playing XI
    const over11Res = await request(app)
      .put(`/api/admin/matches/${matchId}/squad`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        players: indPlayers.map((pid, idx) => ({
          playerId: pid,
          teamId: t1Id,
          isPlaying: true,
          battingOrder: idx + 1,
        })),
      });
    expect(over11Res.status).toBe(400);

    // Reject unrelated team player
    const unrelatedRes = await request(app)
      .put(`/api/admin/matches/${matchId}/squad`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        players: [{ playerId: engP1, teamId: t3Id, isPlaying: true }],
      });
    expect(unrelatedRes.status).toBe(400);

    // Reject duplicate player in squad
    const dupSquadRes = await request(app)
      .put(`/api/admin/matches/${matchId}/squad`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        players: [
          { playerId: indPlayers[0], teamId: t1Id, isPlaying: true },
          { playerId: indPlayers[0], teamId: t1Id, isPlaying: false },
        ],
      });
    expect(dupSquadRes.status).toBe(400);

    // Register valid Playing XI (11 playing + 1 bench for India, 1 playing for Aus)
    const validSquadRes = await request(app)
      .put(`/api/admin/matches/${matchId}/squad`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        players: [
          ...indPlayers.slice(0, 11).map((pid, idx) => ({
            playerId: pid,
            teamId: t1Id,
            isPlaying: true,
            isCaptain: idx === 0,
            battingOrder: idx + 1,
          })),
          {
            playerId: indPlayers[11],
            teamId: t1Id,
            isPlaying: false,
          },
          {
            playerId: ausP1,
            teamId: t2Id,
            isPlaying: true,
            isCaptain: true,
            battingOrder: 1,
          },
        ],
      });
    expect(validSquadRes.status).toBe(200);
    expect(validSquadRes.body.team1Players).toHaveLength(12);
    expect(validSquadRes.body.team2Players).toHaveLength(1);

    // Cannot delete player registered in match squad
    await request(app)
      .delete(`/api/admin/players/${indPlayers[0]}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    // Start match and confirm squad changes are rejected afterward
    await request(app)
      .post(`/api/admin/matches/${matchId}/start`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    await request(app)
      .put(`/api/admin/matches/${matchId}/squad`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ players: [] })
      .expect(409);
  });

  it('scores deliveries with player IDs, rotates strike, handles undo, and computes accurate scorecard stats', async () => {
    const app = createApp();
    const adminToken = await createAuthToken(Role.ADMIN, 'admin-scorecard@example.com');

    const t1 = (
      await request(app)
        .post('/api/admin/teams')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'India', shortName: 'IND', country: 'India' })
    ).body.team.id as string;
    const t2 = (
      await request(app)
        .post('/api/admin/teams')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'New Zealand', shortName: 'NZ', country: 'New Zealand' })
    ).body.team.id as string;

    const rohit = (
      await request(app)
        .post(`/api/admin/teams/${t1}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'R. Sharma', role: 'BATTER' })
    ).body.player.id as string;
    const gill = (
      await request(app)
        .post(`/api/admin/teams/${t1}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'S. Gill', role: 'BATTER' })
    ).body.player.id as string;
    const kohli = (
      await request(app)
        .post(`/api/admin/teams/${t1}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'V. Kohli', role: 'BATTER' })
    ).body.player.id as string;
    const boult = (
      await request(app)
        .post(`/api/admin/teams/${t2}/players`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fullName: 'T. Boult', role: 'BOWLER' })
    ).body.player.id as string;

    const matchId = (
      await request(app)
        .post('/api/admin/matches')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          team1: 'India',
          team2: 'New Zealand',
          format: 'T20',
          venue: 'Wankhede',
          scheduledAt: '2026-12-28T14:00:00.000Z',
        })
    ).body.match.id as string;

    await request(app)
      .patch(`/api/admin/matches/${matchId}/teams`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ team1Id: t1, team2Id: t2 })
      .expect(200);

    await request(app)
      .put(`/api/admin/matches/${matchId}/squad`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        players: [
          { playerId: rohit, teamId: t1, isPlaying: true, battingOrder: 1 },
          { playerId: gill, teamId: t1, isPlaying: true, battingOrder: 2 },
          { playerId: kohli, teamId: t1, isPlaying: true, battingOrder: 3 },
          { playerId: boult, teamId: t2, isPlaying: true, battingOrder: 1 },
        ],
      })
      .expect(200);

    await request(app)
      .post(`/api/admin/matches/${matchId}/start`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Empty scorecard before any balls
    const emptyScorecard = await request(app).get(`/api/matches/${matchId}/scorecard`);
    expect(emptyScorecard.status).toBe(200);
    expect(emptyScorecard.body.innings[0].batting).toHaveLength(0);
    expect(emptyScorecard.body.innings[0].bowling).toHaveLength(0);

    // Reject selecting same player as striker & non-striker or wrong team bowler
    await request(app)
      .patch(`/api/admin/matches/${matchId}/players`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ strikerId: rohit, nonStrikerId: rohit, bowlerId: boult })
      .expect(400);

    await request(app)
      .patch(`/api/admin/matches/${matchId}/players`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ strikerId: rohit, nonStrikerId: gill, bowlerId: kohli })
      .expect(400);

    // Set valid active players
    await request(app)
      .patch(`/api/admin/matches/${matchId}/players`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ strikerId: rohit, nonStrikerId: gill, bowlerId: boult })
      .expect(200);

    // 1. Rohit hits 4 (legal, 4 runs, 1 ball)
    await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runs: 4 })
      .expect(201);

    // 2. Rohit takes 1 run -> strike rotates to Gill
    const afterSingle = await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runs: 1 })
      .expect(201);
    expect(afterSingle.body.innings.strikerId).toBe(gill);
    expect(afterSingle.body.innings.nonStrikerId).toBe(rohit);

    // 3. Wide (+1 extra) -> NOT counted as legal ball or ball faced by Gill, counts against Boult
    await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runs: 0, extras: 1, extraType: 'WIDE' })
      .expect(201);

    // 4. No-ball (+1 extra) + 6 off the bat by Gill -> NOT legal ball, DOES count as ball faced & 6 runs for Gill
    await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runs: 6, extras: 1, extraType: 'NO_BALL' })
      .expect(201);

    // 5. Leg-bye (+2 extras, legal) -> NOT counted as batter runs, NOT counted as bowler runs conceded
    await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runs: 0, extras: 2, extraType: 'LEG_BYE' })
      .expect(201);

    // 6. Run out wicket on Gill -> NOT credited to bowler Boult, Kohli comes in
    await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        runs: 0,
        wicket: true,
        dismissalType: 'run out',
        dismissedPlayerId: gill,
        nextBatterId: kohli,
      })
      .expect(201);

    // 7. Undo last ball and verify player state restores to Gill on strike
    const undoRes = await request(app)
      .delete(`/api/admin/matches/${matchId}/balls/last`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(undoRes.body.match.innings[0].strikerId).toBe(gill);
    expect(undoRes.body.match.innings[0].wickets).toBe(0);

    // Re-record the run out wicket
    await request(app)
      .post(`/api/admin/matches/${matchId}/balls`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        runs: 0,
        wicket: true,
        dismissalType: 'run out',
        dismissedPlayerId: gill,
        nextBatterId: kohli,
      })
      .expect(201);

    const scRes = await request(app).get(`/api/matches/${matchId}/scorecard`);
    expect(scRes.status).toBe(200);

    const inn1 = scRes.body.innings[0];
    expect(inn1.runs).toBe(15); // 4 + 1 + 1(wd) + 7(6+1nb) + 2(lb) + 0
    expect(inn1.wickets).toBe(1);
    expect(inn1.legalBalls).toBe(4);
    expect(inn1.overs).toBe('0.4');
    expect(inn1.extras).toEqual({
      total: 4,
      wides: 1,
      noBalls: 1,
      byes: 0,
      legByes: 2,
    });

    const rohitRow = inn1.batting.find((b: { playerId: string }) => b.playerId === rohit);
    expect(rohitRow).toMatchObject({
      runs: 5,
      balls: 2,
      fours: 1,
      sixes: 0,
      strikeRate: 250,
      isOut: false,
    });

    const gillRow = inn1.batting.find((b: { playerId: string }) => b.playerId === gill);
    expect(gillRow).toMatchObject({
      runs: 6,
      balls: 3, // no-ball + leg-bye + run-out ball (wide excluded!)
      fours: 0,
      sixes: 1,
      isOut: true,
      dismissalText: 'run out',
    });

    const boultRow = inn1.bowling.find((b: { playerId: string }) => b.playerId === boult);
    expect(boultRow).toMatchObject({
      legalBalls: 4,
      overs: '0.4',
      runsConceded: 13, // 4 + 1 + 1(wd) + 7(6+1nb); leg-bye(2) excluded!
      wickets: 0, // run out NOT credited to bowler!
      wides: 1,
      noBalls: 1,
    });

    expect(inn1.fallOfWickets).toEqual([
      {
        wicketNumber: 1,
        score: 15,
        over: '0.4',
        playerId: gill,
        playerName: 'S. Gill',
      },
    ]);
  });
});
