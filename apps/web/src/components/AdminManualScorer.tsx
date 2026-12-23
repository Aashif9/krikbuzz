'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  BallDto,
  ExtraType,
  MatchAuditLogDto,
  MatchDto,
  MatchPlayerDto,
} from '@krikbuzz/types';
import {
  correctLastBall,
  fetchMatchAuditLogs,
  fetchMatchSquad,
  recordManualBall,
  setActivePlayers,
  undoManualBall,
} from '@/services/admin';
import { fetchMatchBalls } from '@/services/matches';
import { ApiError } from '@/services/apiClient';

interface AdminManualScorerProps {
  match: MatchDto;
  onMatchUpdated: (updated: MatchDto) => void;
  onClose: () => void;
}

const RUN_OPTIONS = [0, 1, 2, 3, 4, 6] as const;
const EXTRA_OPTIONS: Array<{ value: '' | ExtraType; label: string }> = [
  { value: '', label: 'None' },
  { value: 'WIDE', label: 'Wide' },
  { value: 'NO_BALL', label: 'No Ball' },
  { value: 'BYE', label: 'Bye' },
  { value: 'LEG_BYE', label: 'Leg Bye' },
];

function createClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatBallLabel(ball: BallDto): string {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'WIDE') return `${ball.extras}wd`;
  if (ball.extraType === 'NO_BALL') return `${ball.runs}+${ball.extras}nb`;
  if (ball.extraType === 'BYE') return `${ball.extras}b`;
  if (ball.extraType === 'LEG_BYE') return `${ball.extras}lb`;
  return String(ball.runs);
}

export function AdminManualScorer({
  match,
  onMatchUpdated,
  onClose,
}: AdminManualScorerProps) {
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    match.innings[0];

  const [team1Playing, setTeam1Playing] = useState<MatchPlayerDto[]>([]);
  const [team2Playing, setTeam2Playing] = useState<MatchPlayerDto[]>([]);
  const [balls, setBalls] = useState<BallDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<MatchAuditLogDto[]>([]);

  const [strikerId, setStrikerId] = useState(activeInnings?.strikerId ?? '');
  const [nonStrikerId, setNonStrikerId] = useState(
    activeInnings?.nonStrikerId ?? '',
  );
  const [bowlerId, setBowlerId] = useState(activeInnings?.bowlerId ?? '');

  const [strikerName, setStrikerName] = useState(
    activeInnings?.strikerName ?? '',
  );
  const [nonStrikerName, setNonStrikerName] = useState(
    activeInnings?.nonStrikerName ?? '',
  );
  const [bowlerName, setBowlerName] = useState(
    activeInnings?.bowlerName ?? '',
  );

  const [runs, setRuns] = useState<number>(0);
  const [extraType, setExtraType] = useState<'' | ExtraType>('');
  const [extras, setExtras] = useState<number>(0);
  const [wicket, setWicket] = useState<boolean>(false);
  const [dismissalType, setDismissalType] = useState<string>('');
  const [dismissedPlayerId, setDismissedPlayerId] = useState<string>('');
  const [nextBatterId, setNextBatterId] = useState<string>('');
  const [nextBatterName, setNextBatterName] = useState<string>('');

  // Audited correction modal state
  const [showCorrection, setShowCorrection] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionConfirmed, setCorrectionConfirmed] = useState(false);

  const [pendingRequestId, setPendingRequestId] = useState<string>(() =>
    createClientRequestId(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadScorerContext = useCallback(async () => {
    const [squadRes, ballsRes, auditRes] = await Promise.allSettled([
      fetchMatchSquad(match.id),
      fetchMatchBalls(match.id, 0),
      fetchMatchAuditLogs(match.id),
    ]);

    if (squadRes.status === 'fulfilled') {
      setTeam1Playing(squadRes.value.team1Players.filter((p) => p.isPlaying));
      setTeam2Playing(squadRes.value.team2Players.filter((p) => p.isPlaying));
    }
    if (ballsRes.status === 'fulfilled') {
      setBalls(ballsRes.value.balls);
    }
    if (auditRes.status === 'fulfilled') {
      setAuditLogs(auditRes.value.logs);
    }
  }, [match.id]);

  useEffect(() => {
    void loadScorerContext();
  }, [loadScorerContext]);

  useEffect(() => {
    setStrikerId(activeInnings?.strikerId ?? '');
    setNonStrikerId(activeInnings?.nonStrikerId ?? '');
    setBowlerId(activeInnings?.bowlerId ?? '');
    setStrikerName(activeInnings?.strikerName ?? '');
    setNonStrikerName(activeInnings?.nonStrikerName ?? '');
    setBowlerName(activeInnings?.bowlerName ?? '');
  }, [
    activeInnings?.strikerId,
    activeInnings?.nonStrikerId,
    activeInnings?.bowlerId,
    activeInnings?.strikerName,
    activeInnings?.nonStrikerName,
    activeInnings?.bowlerName,
  ]);

  let team1BatsFirst = true;
  if (match.tossWinner && match.tossDecision) {
    const team1WonToss =
      match.tossWinner.toLowerCase() === match.team1.toLowerCase();
    team1BatsFirst =
      (team1WonToss && match.tossDecision === 'BAT') ||
      (!team1WonToss && match.tossDecision === 'BOWL');
  }
  const team1IsBatting =
    match.currentInnings === 1 ? team1BatsFirst : !team1BatsFirst;

  const battingXI = team1IsBatting ? team1Playing : team2Playing;
  const bowlingXI = team1IsBatting ? team2Playing : team1Playing;
  const hasSquadPlayers = battingXI.length > 0 && bowlingXI.length > 0;
  const battingTeam = team1IsBatting ? match.team1 : match.team2;

  const currentInningsBalls = balls.filter(
    (b) => b.innings === match.currentInnings,
  );
  const currentOverNumber =
    Math.floor((activeInnings?.legalBalls ?? 0) / 6) + 1;
  const currentOverBalls = currentInningsBalls.filter(
    (b) => b.over === currentOverNumber,
  );
  const lastBall = balls.length > 0 ? balls[balls.length - 1]! : null;

  function handleExtraTypeChange(next: '' | ExtraType) {
    setExtraType(next);
    if (next === '') {
      setExtras(0);
    } else if (extras === 0) {
      setExtras(1);
    }
  }

  function buildBallPayload(includeRequestId: boolean) {
    return {
      runs,
      extras: extraType ? Math.max(1, extras) : 0,
      extraType: extraType || null,
      wicket,
      dismissalType: wicket ? dismissalType.trim() || null : null,
      ...(hasSquadPlayers
        ? {
            strikerId: strikerId || null,
            nonStrikerId: nonStrikerId || null,
            bowlerId: bowlerId || null,
            dismissedPlayerId: wicket
              ? dismissedPlayerId || strikerId || null
              : null,
            nextBatterId: wicket ? nextBatterId || null : null,
          }
        : {
            strikerName: strikerName.trim() || null,
            nonStrikerName: nonStrikerName.trim() || null,
            bowlerName: bowlerName.trim() || null,
            nextBatterName: wicket ? nextBatterName.trim() || null : null,
          }),
      ...(includeRequestId ? { clientRequestId: pendingRequestId } : {}),
    };
  }

  function resetDeliveryInputs() {
    setRuns(0);
    setExtraType('');
    setExtras(0);
    setWicket(false);
    setDismissalType('');
    setDismissedPlayerId('');
    setNextBatterId('');
    setNextBatterName('');
    setPendingRequestId(createClientRequestId());
  }

  async function handleSavePlayers(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const payload = hasSquadPlayers
        ? {
            strikerId: strikerId || null,
            nonStrikerId: nonStrikerId || null,
            bowlerId: bowlerId || null,
          }
        : {
            strikerName: strikerName.trim() || null,
            nonStrikerName: nonStrikerName.trim() || null,
            bowlerName: bowlerName.trim() || null,
          };

      const res = await setActivePlayers(match.id, payload);
      onMatchUpdated(res.match);
      setStatusMsg('Updated active striker, non-striker, and bowler.');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to update players.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRecordBall() {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await recordManualBall(match.id, buildBallPayload(true));
      onMatchUpdated(res.match);
      setBalls((prev) =>
        prev.some((b) => b.seq === res.ball.seq) ? prev : [...prev, res.ball],
      );
      resetDeliveryInputs();
      setStatusMsg(
        `Recorded ball #${res.ball.seq} (${res.ball.over - 1}.${res.ball.ball} ov).`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to record delivery.',
      );
      setPendingRequestId(createClientRequestId());
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUndo() {
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await undoManualBall(match.id);
      onMatchUpdated(res.match);
      setBalls((prev) => prev.filter((b) => b.seq !== res.undoneSeq));
      setStatusMsg(`Undid delivery #${res.undoneSeq} (audited).`);
      const auditRes = await fetchMatchAuditLogs(match.id);
      setAuditLogs(auditRes.logs);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to undo last ball.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCorrectLastBall(event: FormEvent) {
    event.preventDefault();
    if (submitting || !correctionConfirmed || !correctionReason.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await correctLastBall(match.id, {
        reason: correctionReason.trim(),
        confirmed: true,
        replacement: buildBallPayload(false),
      });
      onMatchUpdated(res.match);
      setBalls((prev) => [
        ...prev.filter((b) => b.seq !== res.undoneSeq),
        res.ball,
      ]);
      resetDeliveryInputs();
      setShowCorrection(false);
      setCorrectionReason('');
      setCorrectionConfirmed(false);
      setStatusMsg(
        `Audited correction applied: #${res.undoneSeq} replaced by #${res.ball.seq}.`,
      );
      const auditRes = await fetchMatchAuditLogs(match.id);
      setAuditLogs(auditRes.logs);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Failed to apply correction.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const inningsCompleted = activeInnings?.status === 'COMPLETED';

  return (
    <div className="rounded-md border border-light-primary bg-light-surface p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-light-primary">
              Manual Live Scorer • Innings {match.currentInnings}
            </span>
            <span className="rounded bg-light-surface-elevated px-2 py-0.5 font-mono text-[11px] font-semibold text-light-on-surface-muted">
              {activeInnings?.status ?? 'IN_PROGRESS'}
            </span>
          </div>
          <h3 className="mt-1 font-display text-lg font-bold text-light-on-surface">
            {battingTeam}: {activeInnings?.runs ?? 0}/{activeInnings?.wickets ?? 0}{' '}
            <span className="font-mono text-sm font-normal text-light-on-surface-muted">
              ({activeInnings?.overs ?? '0.0'} / {match.oversLimit} ov • CRR{' '}
              {(activeInnings?.runRate ?? 0).toFixed(2)})
            </span>
          </h3>
          <p className="mt-1 text-xs text-light-on-surface-muted">
            Striker:{' '}
            <strong className="text-light-on-surface">
              {activeInnings?.strikerName ?? 'Unset'}
            </strong>{' '}
            • Non-Striker:{' '}
            <strong className="text-light-on-surface">
              {activeInnings?.nonStrikerName ?? 'Unset'}
            </strong>{' '}
            • Bowler:{' '}
            <strong className="text-light-on-surface">
              {activeInnings?.bowlerName ?? 'Unset'}
            </strong>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-semibold text-light-on-surface-muted hover:text-light-on-surface"
        >
          Close Scorer
        </button>
      </div>

      {/* Current Over Delivery Sequence */}
      <div className="flex flex-wrap items-center gap-2 rounded border border-light-outline bg-light-surface-card px-3 py-2">
        <span className="font-mono text-xs font-bold text-light-on-surface-muted mr-1">
          Over {currentOverNumber}:
        </span>
        {currentOverBalls.length === 0 ? (
          <span className="text-xs text-light-on-surface-muted">
            No deliveries bowled in this over yet.
          </span>
        ) : (
          currentOverBalls.map((ball) => (
            <span
              key={ball.seq}
              className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold ${
                ball.wicket
                  ? 'bg-light-error text-light-on-error'
                  : ball.runs >= 4
                    ? 'bg-light-primary text-light-on-primary'
                    : 'bg-light-surface-elevated text-light-on-surface'
              }`}
            >
              {formatBallLabel(ball)}
            </span>
          ))
        )}
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="rounded bg-light-error-container px-3 py-2 text-xs font-semibold text-light-on-error-container"
        >
          {errorMsg}
        </p>
      )}
      {statusMsg && (
        <p
          role="status"
          className="rounded bg-light-primary-container px-3 py-2 text-xs font-semibold text-light-on-primary-container"
        >
          {statusMsg}
        </p>
      )}

      {/* Active Striker / Non-Striker / Bowler */}
      <form
        onSubmit={(e) => void handleSavePlayers(e)}
        className="grid grid-cols-1 gap-3 sm:grid-cols-4 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
            Striker *
          </label>
          {hasSquadPlayers ? (
            <select
              value={strikerId}
              onChange={(e) => setStrikerId(e.target.value)}
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            >
              <option value="">Select Striker</option>
              {battingXI.map((mp) => (
                <option key={mp.playerId} value={mp.playerId}>
                  {mp.player.fullName}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={strikerName}
              onChange={(e) => setStrikerName(e.target.value)}
              placeholder="e.g. R. Sharma"
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            />
          )}
        </div>
        <div>
          <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
            Non-Striker
          </label>
          {hasSquadPlayers ? (
            <select
              value={nonStrikerId}
              onChange={(e) => setNonStrikerId(e.target.value)}
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            >
              <option value="">Select Non-Striker</option>
              {battingXI.map((mp) => (
                <option key={mp.playerId} value={mp.playerId}>
                  {mp.player.fullName}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={nonStrikerName}
              onChange={(e) => setNonStrikerName(e.target.value)}
              placeholder="e.g. S. Gill"
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            />
          )}
        </div>
        <div>
          <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
            Bowler
          </label>
          {hasSquadPlayers ? (
            <select
              value={bowlerId}
              onChange={(e) => setBowlerId(e.target.value)}
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            >
              <option value="">Select Bowler</option>
              {bowlingXI.map((mp) => (
                <option key={mp.playerId} value={mp.playerId}>
                  {mp.player.fullName}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={bowlerName}
              onChange={(e) => setBowlerName(e.target.value)}
              placeholder="e.g. J. Archer"
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
            />
          )}
        </div>
        <button
          type="submit"
          disabled={submitting || inningsCompleted}
          className="rounded border border-light-outline bg-light-surface-card px-3 py-2 text-xs font-semibold text-light-on-surface hover:bg-light-surface-elevated disabled:opacity-50"
        >
          Update Players
        </button>
      </form>

      {/* Ball Scoring Controls */}
      <div className="space-y-4 border-t border-light-outline pt-4">
        <div>
          <div className="text-xs font-semibold text-light-on-surface-muted mb-2">
            Bat Runs
          </div>
          <div className="flex flex-wrap gap-2">
            {RUN_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setRuns(value)}
                className={`h-10 w-12 rounded font-mono text-sm font-bold transition ${
                  runs === value
                    ? 'bg-light-primary text-light-on-primary'
                    : 'border border-light-outline bg-light-surface-card text-light-on-surface hover:bg-light-surface-elevated'
                }`}
              >
                {value}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
              Extra Type
            </label>
            <select
              value={extraType}
              onChange={(e) =>
                handleExtraTypeChange(e.target.value as '' | ExtraType)
              }
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface"
            >
              {EXTRA_OPTIONS.map((opt) => (
                <option key={opt.label} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
              Extra Runs
            </label>
            <input
              type="number"
              min={extraType ? 1 : 0}
              max={7}
              disabled={!extraType}
              value={extras}
              onChange={(e) =>
                setExtras(Math.max(0, Number.parseInt(e.target.value, 10) || 0))
              }
              className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm text-light-on-surface disabled:opacity-50"
            />
          </div>

          <div className="flex items-end">
            <label className="flex items-center gap-2 rounded border border-light-outline bg-light-surface-card px-3 py-2 text-sm font-semibold text-light-error cursor-pointer w-full">
              <input
                type="checkbox"
                checked={wicket}
                onChange={(e) => setWicket(e.target.checked)}
              />
              <span>Wicket</span>
            </label>
          </div>
        </div>

        {wicket && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Dismissal Type
              </label>
              <input
                type="text"
                value={dismissalType}
                onChange={(e) => setDismissalType(e.target.value)}
                placeholder="e.g. caught, bowled, run out"
                className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
              />
            </div>
            {hasSquadPlayers && (
              <div>
                <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                  Dismissed Batter
                </label>
                <select
                  value={dismissedPlayerId || strikerId}
                  onChange={(e) => setDismissedPlayerId(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
                >
                  {strikerId && (
                    <option value={strikerId}>
                      {battingXI.find((p) => p.playerId === strikerId)?.player
                        .fullName ?? 'Striker'}
                    </option>
                  )}
                  {nonStrikerId && (
                    <option value={nonStrikerId}>
                      {battingXI.find((p) => p.playerId === nonStrikerId)
                        ?.player.fullName ?? 'Non-Striker'}
                    </option>
                  )}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-light-on-surface-muted mb-1">
                Next Batter (Optional)
              </label>
              {hasSquadPlayers ? (
                <select
                  value={nextBatterId}
                  onChange={(e) => setNextBatterId(e.target.value)}
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
                >
                  <option value="">Select later</option>
                  {battingXI
                    .filter(
                      (p) =>
                        p.playerId !== strikerId &&
                        p.playerId !== nonStrikerId,
                    )
                    .map((mp) => (
                      <option key={mp.playerId} value={mp.playerId}>
                        {mp.player.fullName}
                      </option>
                    ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={nextBatterName}
                  onChange={(e) => setNextBatterName(e.target.value)}
                  placeholder="e.g. V. Kohli"
                  className="w-full rounded border border-light-outline bg-light-surface-card px-3 py-1.5 text-sm text-light-on-surface"
                />
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={submitting || balls.length === 0}
              onClick={() => void handleUndo()}
              className="rounded border border-light-warning bg-light-warning-container px-4 py-2 text-xs font-bold text-light-on-warning-container disabled:opacity-50"
            >
              Undo Last Ball
            </button>
            <button
              type="button"
              disabled={submitting || balls.length === 0}
              onClick={() => {
                setShowCorrection((prev) => !prev);
                setCorrectionConfirmed(false);
              }}
              className="rounded border border-light-secondary bg-light-secondary-container px-4 py-2 text-xs font-bold text-light-on-secondary-container disabled:opacity-50"
            >
              {showCorrection ? 'Cancel Correction' : 'Correct Last Delivery'}
            </button>
          </div>

          <button
            type="button"
            disabled={submitting || match.status !== 'LIVE' || inningsCompleted}
            onClick={() => void handleRecordBall()}
            className="rounded bg-light-primary px-6 py-2.5 text-sm font-bold text-light-on-primary transition hover:opacity-95 disabled:opacity-50"
          >
            {submitting
              ? 'Recording...'
              : inningsCompleted
                ? 'Innings Completed'
                : 'Record Delivery'}
          </button>
        </div>
      </div>

      {/* Audited Correction Workflow */}
      {showCorrection && lastBall && (
        <form
          onSubmit={(e) => void handleCorrectLastBall(e)}
          className="rounded-md border border-light-secondary bg-light-surface-card p-4 space-y-3"
        >
          <h4 className="font-display text-sm font-bold text-light-on-surface">
            Audited Correction for Delivery #{lastBall.seq} (
            {lastBall.over - 1}.{lastBall.ball} ov)
          </h4>
          <p className="text-xs text-light-on-surface-muted">
            Current recorded values: <strong>{formatBallLabel(lastBall)}</strong>{' '}
            ({lastBall.runs} bat runs, {lastBall.extras} extras
            {lastBall.wicket ? ', WICKET' : ''}). Submitting replaces it with
            your currently selected run/extra/wicket values above and records an
            audit entry.
          </p>
          <input
            type="text"
            required
            minLength={3}
            value={correctionReason}
            onChange={(e) => setCorrectionReason(e.target.value)}
            placeholder="Reason for correction (required for audit log)"
            className="w-full rounded border border-light-outline bg-light-surface px-3 py-1.5 text-sm text-light-on-surface"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-light-on-surface cursor-pointer">
            <input
              type="checkbox"
              checked={correctionConfirmed}
              onChange={(e) => setCorrectionConfirmed(e.target.checked)}
            />
            <span>
              I confirm replacing delivery #{lastBall.seq} and broadcasting the
              corrected state.
            </span>
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={
                submitting ||
                !correctionConfirmed ||
                correctionReason.trim().length < 3
              }
              className="rounded bg-light-secondary px-4 py-2 text-xs font-bold text-light-on-secondary disabled:opacity-50"
            >
              Confirm Audited Correction
            </button>
          </div>
        </form>
      )}

      {/* Recent Audit Log */}
      {auditLogs.length > 0 && (
        <div className="border-t border-light-outline pt-3 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-light-on-surface-muted">
            Recent Match Audit Trail
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-light-outline rounded border border-light-outline bg-light-surface-card text-xs">
            {auditLogs.slice(0, 8).map((log) => (
              <div
                key={log.id}
                className="px-3 py-2 flex items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono font-bold text-light-secondary mr-2">
                    {log.action}
                  </span>
                  <span className="text-light-on-surface">{log.details}</span>
                </div>
                <span className="font-mono text-[11px] text-light-on-surface-muted shrink-0">
                  {new Date(log.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
