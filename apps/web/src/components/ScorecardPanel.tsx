'use client';

import { useState } from 'react';
import type { BallDto, MatchDto } from '@krikbuzz/types';

interface ScorecardPanelProps {
  match: MatchDto;
  balls: BallDto[];
  onBackToLive: () => void;
}

export function ScorecardPanel(_props: ScorecardPanelProps) {
  const [selectedInnings, setSelectedInnings] = useState<'aus' | 'ind'>('aus');

  return (
    <div className="space-y-5">
      {/* Page Title + Innings Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display font-bold text-headline-sm text-light-on-surface">
            Match Scorecard
          </h2>
          <p className="text-body-sm text-light-on-surface-muted mt-0.5">
            Complete batting, bowling, fall of wickets, and over-by-over breakdown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex rounded-md border border-light-outline bg-light-surface-card p-1 gap-1"
            role="tablist"
            aria-label="Innings selector"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedInnings === 'aus'}
              onClick={() => setSelectedInnings('aus')}
              className={`px-3 py-1.5 rounded text-label-md transition-colors ${
                selectedInnings === 'aus'
                  ? 'bg-light-primary-container text-light-on-primary-container font-semibold'
                  : 'text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              Australia • 158/5 (17.2)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={selectedInnings === 'ind'}
              onClick={() => setSelectedInnings('ind')}
              className={`px-3 py-1.5 rounded text-label-md transition-colors ${
                selectedInnings === 'ind'
                  ? 'bg-light-primary-container text-light-on-primary-container font-semibold'
                  : 'text-light-on-surface-muted hover:text-light-on-surface'
              }`}
            >
              India • 186/4 (20.0)
            </button>
          </div>
        </div>
      </div>

      {/* INNINGS 2: AUSTRALIA */}
      {selectedInnings === 'aus' && (
        <div className="space-y-5">
          {/* 4-Stat Innings Summary Strip */}
          <section
            className="bg-light-surface-card border border-light-outline rounded-md shadow-sm grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-light-outline"
            aria-label="Australia innings summary metrics"
          >
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Run Rate
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
                9.12
              </div>
            </div>
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Extras
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
                8{' '}
                <span className="text-mono-sm font-normal text-light-on-surface-muted">
                  (lb 3, w 5)
                </span>
              </div>
            </div>
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Boundaries (4s / 6s)
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-primary tabular-nums mt-0.5">
                15 / 6
              </div>
            </div>
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Dot Balls
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
                34
              </div>
            </div>
          </section>

          {/* Two-Column Scorecard Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 8 Cols: Full Batting + Full Bowling */}
            <div className="lg:col-span-8 space-y-5">
              {/* Batting Card */}
              <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-display font-bold text-title-md text-light-on-surface">
                      Australia Batting
                    </span>
                    <span className="px-2 py-0.5 rounded bg-light-primary-container text-light-on-primary-container text-label-sm font-semibold">
                      INNINGS 2
                    </span>
                  </div>
                  <span className="font-mono text-mono-md font-bold text-light-primary tabular-nums">
                    158/5 (17.2 Ov)
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-body-sm">
                    <thead>
                      <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                        <th className="py-2.5 px-4">Batter</th>
                        <th className="py-2.5 px-2.5 text-right">R</th>
                        <th className="py-2.5 px-2.5 text-right">B</th>
                        <th className="py-2.5 px-2.5 text-right">4s</th>
                        <th className="py-2.5 px-2.5 text-right">6s</th>
                        <th className="py-2.5 px-4 text-right">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline tabular-nums">
                      <tr className="bg-light-primary-container/20">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-light-on-surface">
                            T. Head*
                          </div>
                          <div className="text-label-sm text-light-primary font-medium mt-0.5">
                            not out
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-bold text-light-on-surface">
                          64
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">39</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">6</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">3</td>
                        <td className="py-2.5 px-4 text-right font-mono text-light-primary font-semibold">
                          164.1
                        </td>
                      </tr>
                      <tr className="bg-light-primary-container/20">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-light-on-surface">
                            G. Maxwell
                          </div>
                          <div className="text-label-sm text-light-primary font-medium mt-0.5">
                            not out
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-bold text-light-on-surface">
                          31
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">18</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">3</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">2</td>
                        <td className="py-2.5 px-4 text-right font-mono text-light-primary font-semibold">
                          172.2
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            M. Marsh (c)
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            c Shubman Gill • b Hardik Pandya
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          28
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">21</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">3</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">1</td>
                        <td className="py-2.5 px-4 text-right font-mono">133.3</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            M. Stoinis
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            b Jasprit Bumrah
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          15
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">12</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">2</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">0</td>
                        <td className="py-2.5 px-4 text-right font-mono">125.0</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            T. David
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            c Suryakumar Yadav • b Arshdeep Singh
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          4
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">3</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">1</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">0</td>
                        <td className="py-2.5 px-4 text-right font-mono">133.3</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            J. Inglis (wk)
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            lbw • b Kuldeep Yadav
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          8
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">9</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">1</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">0</td>
                        <td className="py-2.5 px-4 text-right font-mono">88.9</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            M. Short
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            c Rishabh Pant • b Jasprit Bumrah
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          0
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">2</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">0</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">0</td>
                        <td className="py-2.5 px-4 text-right font-mono">0.0</td>
                      </tr>
                      <tr className="bg-light-surface">
                        <td className="py-2.5 px-4 font-medium text-light-on-surface-muted">
                          Extras{' '}
                          <span className="text-label-sm font-normal ml-2">
                            (b 0, lb 3, w 5, nb 0, p 0)
                          </span>
                        </td>
                        <td
                          className="py-2.5 px-2.5 text-right font-mono font-semibold text-light-on-surface"
                          colSpan={4}
                        />
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-light-on-surface">
                          8
                        </td>
                      </tr>
                      <tr className="bg-light-surface-elevated/50 font-semibold">
                        <td className="py-3 px-4 text-light-on-surface">
                          Total{' '}
                          <span className="text-label-sm text-light-on-surface-muted font-normal ml-2">
                            5 wickets • 17.2 overs • RR 9.12
                          </span>
                        </td>
                        <td className="py-3 px-2.5" colSpan={4} />
                        <td className="py-3 px-4 text-right font-mono text-mono-md font-bold text-light-on-surface">
                          158
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Yet to Bat */}
                <div className="px-4 py-3 border-t border-light-outline bg-light-surface text-body-sm">
                  <span className="text-label-sm font-semibold text-light-on-surface-muted uppercase mr-2">
                    Yet to Bat:
                  </span>
                  <span className="text-light-on-surface">
                    P. Cummins, M. Starc, A. Zampa, J. Hazlewood
                  </span>
                </div>
              </section>

              {/* Bowling Card */}
              <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
                  <span className="font-display font-bold text-title-md text-light-on-surface">
                    India Bowling
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-body-sm">
                    <thead>
                      <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                        <th className="py-2.5 px-4">Bowler</th>
                        <th className="py-2.5 px-2 text-right">O</th>
                        <th className="py-2.5 px-2 text-right">M</th>
                        <th className="py-2.5 px-2 text-right">R</th>
                        <th className="py-2.5 px-2 text-right">W</th>
                        <th className="py-2.5 px-2 text-right">ECON</th>
                        <th className="py-2.5 px-2 text-right">0s</th>
                        <th className="py-2.5 px-2 text-right">4s</th>
                        <th className="py-2.5 px-2 text-right">6s</th>
                        <th className="py-2.5 px-4 text-right">WD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline tabular-nums">
                      <tr className="bg-light-primary-container/20">
                        <td className="py-2.5 px-4 font-semibold text-light-on-surface whitespace-nowrap">
                          J. Bumrah*{' '}
                          <span className="text-label-sm text-light-primary font-normal ml-1">
                            Bowling
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">3.2</td>
                        <td className="py-2.5 px-2 text-right font-mono">0</td>
                        <td className="py-2.5 px-2 text-right font-mono">24</td>
                        <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                          2
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold">
                          7.20
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">9</td>
                        <td className="py-2.5 px-2 text-right font-mono">2</td>
                        <td className="py-2.5 px-2 text-right font-mono">0</td>
                        <td className="py-2.5 px-4 text-right font-mono">1</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium text-light-on-surface whitespace-nowrap">
                          Arshdeep Singh
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">4.0</td>
                        <td className="py-2.5 px-2 text-right font-mono">0</td>
                        <td className="py-2.5 px-2 text-right font-mono">38</td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold">
                          1
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">9.50</td>
                        <td className="py-2.5 px-2 text-right font-mono">8</td>
                        <td className="py-2.5 px-2 text-right font-mono">4</td>
                        <td className="py-2.5 px-2 text-right font-mono">2</td>
                        <td className="py-2.5 px-4 text-right font-mono">2</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium text-light-on-surface whitespace-nowrap">
                          Hardik Pandya
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">3.0</td>
                        <td className="py-2.5 px-2 text-right font-mono">0</td>
                        <td className="py-2.5 px-2 text-right font-mono">31</td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold">
                          1
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">10.33</td>
                        <td className="py-2.5 px-2 text-right font-mono">5</td>
                        <td className="py-2.5 px-2 text-right font-mono">4</td>
                        <td className="py-2.5 px-2 text-right font-mono">1</td>
                        <td className="py-2.5 px-4 text-right font-mono">1</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium text-light-on-surface whitespace-nowrap">
                          Kuldeep Yadav
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">4.0</td>
                        <td className="py-2.5 px-2 text-right font-mono">0</td>
                        <td className="py-2.5 px-2 text-right font-mono">29</td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold">
                          1
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">7.25</td>
                        <td className="py-2.5 px-2 text-right font-mono">7</td>
                        <td className="py-2.5 px-2 text-right font-mono">2</td>
                        <td className="py-2.5 px-2 text-right font-mono">2</td>
                        <td className="py-2.5 px-4 text-right font-mono">0</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4 font-medium text-light-on-surface whitespace-nowrap">
                          Axar Patel
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">3.0</td>
                        <td className="py-2.5 px-2 text-right font-mono">0</td>
                        <td className="py-2.5 px-2 text-right font-mono">33</td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold">
                          0
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono">11.00</td>
                        <td className="py-2.5 px-2 text-right font-mono">5</td>
                        <td className="py-2.5 px-2 text-right font-mono">3</td>
                        <td className="py-2.5 px-2 text-right font-mono">1</td>
                        <td className="py-2.5 px-4 text-right font-mono">1</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            {/* Right 4 Cols: Fall of Wickets + Over-by-Over Breakdown */}
            <aside className="lg:col-span-4 space-y-5">
              {/* Fall of Wickets */}
              <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
                  <h3 className="font-display font-bold text-title-md text-light-on-surface">
                    Fall of Wickets
                  </h3>
                  <span className="text-label-sm text-light-on-surface-muted uppercase">
                    5 Wickets
                  </span>
                </div>
                <div className="divide-y divide-light-outline text-body-sm tabular-nums">
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-bold text-light-error mr-1.5">
                        1-12
                      </span>
                      <span className="font-medium text-light-on-surface">
                        M. Short
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-light-on-surface-muted">
                      1.4 ov
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-bold text-light-error mr-1.5">
                        2-44
                      </span>
                      <span className="font-medium text-light-on-surface">
                        J. Inglis
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-light-on-surface-muted">
                      5.2 ov
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-bold text-light-error mr-1.5">
                        3-82
                      </span>
                      <span className="font-medium text-light-on-surface">
                        M. Stoinis
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-light-on-surface-muted">
                      9.5 ov
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-bold text-light-error mr-1.5">
                        4-106
                      </span>
                      <span className="font-medium text-light-on-surface">
                        T. David
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-light-on-surface-muted">
                      12.4 ov
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <span className="font-mono font-bold text-light-error mr-1.5">
                        5-142
                      </span>
                      <span className="font-medium text-light-on-surface">
                        M. Marsh
                      </span>
                    </div>
                    <span className="font-mono text-mono-sm text-light-on-surface-muted">
                      16.3 ov
                    </span>
                  </div>
                </div>
              </section>

              {/* Over-by-Over Breakdown */}
              <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
                  <h3 className="font-display font-bold text-title-md text-light-on-surface">
                    Over-by-Over
                  </h3>
                  <span className="text-label-sm text-light-on-surface-muted uppercase">
                    Last 6 Overs
                  </span>
                </div>
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead>
                    <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                      <th className="py-2 px-4">Over</th>
                      <th className="py-2 px-2 text-right">Runs</th>
                      <th className="py-2 px-2 text-right">Wkts</th>
                      <th className="py-2 px-2 text-right">Ext</th>
                      <th className="py-2 px-4 text-right">Balls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline tabular-nums">
                    <tr className="bg-light-primary-container/20">
                      <td className="py-2.5 px-4 font-mono font-semibold text-light-primary">
                        Over 18*
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                        4
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-4 text-right font-mono">2</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono font-semibold text-light-on-surface">
                        Over 17
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                        6
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold text-light-error">
                        1
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-4 text-right font-mono">6</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono font-semibold text-light-on-surface">
                        Over 16
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                        11
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-2 text-right font-mono">1</td>
                      <td className="py-2.5 px-4 text-right font-mono">7</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono font-semibold text-light-on-surface">
                        Over 15
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                        9
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-4 text-right font-mono">6</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono font-semibold text-light-on-surface">
                        Over 14
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                        14
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-2 text-right font-mono">2</td>
                      <td className="py-2.5 px-4 text-right font-mono">7</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-4 font-mono font-semibold text-light-on-surface">
                        Over 13
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold text-light-primary">
                        7
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold text-light-error">
                        1
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">0</td>
                      <td className="py-2.5 px-4 text-right font-mono">6</td>
                    </tr>
                  </tbody>
                </table>
              </section>
            </aside>
          </div>
        </div>
      )}

      {/* INNINGS 1: INDIA */}
      {selectedInnings === 'ind' && (
        <div className="space-y-5">
          <section
            className="bg-light-surface-card border border-light-outline rounded-md shadow-sm grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-light-outline"
            aria-label="India innings summary metrics"
          >
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Run Rate
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
                9.30
              </div>
            </div>
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Extras
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
                10{' '}
                <span className="text-mono-sm font-normal text-light-on-surface-muted">
                  (lb 4, w 6)
                </span>
              </div>
            </div>
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Boundaries (4s / 6s)
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-primary tabular-nums mt-0.5">
                16 / 9
              </div>
            </div>
            <div className="p-3.5 text-center">
              <div className="text-label-sm text-light-on-surface-muted uppercase">
                Dot Balls
              </div>
              <div className="font-mono text-mono-lg font-bold text-light-on-surface tabular-nums mt-0.5">
                38
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-8 space-y-5">
              <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-display font-bold text-title-md text-light-on-surface">
                      India Batting
                    </span>
                    <span className="px-2 py-0.5 rounded bg-light-surface-elevated text-light-on-surface-muted text-label-sm font-semibold">
                      INNINGS 1
                    </span>
                  </div>
                  <span className="font-mono text-mono-md font-bold text-light-on-surface tabular-nums">
                    186/4 (20.0 Ov)
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-body-sm">
                    <thead>
                      <tr className="border-b border-light-outline text-label-sm text-light-on-surface-muted uppercase bg-light-surface">
                        <th className="py-2.5 px-4">Batter</th>
                        <th className="py-2.5 px-2.5 text-right">R</th>
                        <th className="py-2.5 px-2.5 text-right">B</th>
                        <th className="py-2.5 px-2.5 text-right">4s</th>
                        <th className="py-2.5 px-2.5 text-right">6s</th>
                        <th className="py-2.5 px-4 text-right">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline tabular-nums">
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            S. Yadav (c)
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            c Travis Head • b Mitchell Starc
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-bold">
                          72
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">41</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">7</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">4</td>
                        <td className="py-2.5 px-4 text-right font-mono">175.6</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            S. Gill
                          </div>
                          <div className="text-label-sm text-light-on-surface-muted mt-0.5">
                            b Adam Zampa
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          48
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">34</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">5</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">1</td>
                        <td className="py-2.5 px-4 text-right font-mono">141.2</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            R. Pant (wk)
                          </div>
                          <div className="text-label-sm text-light-primary font-medium mt-0.5">
                            not out
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          34
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">19</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">3</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">2</td>
                        <td className="py-2.5 px-4 text-right font-mono">178.9</td>
                      </tr>
                      <tr>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-light-on-surface">
                            H. Pandya
                          </div>
                          <div className="text-label-sm text-light-primary font-medium mt-0.5">
                            not out
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                          22
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono">11</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">1</td>
                        <td className="py-2.5 px-2.5 text-right font-mono">2</td>
                        <td className="py-2.5 px-4 text-right font-mono">200.0</td>
                      </tr>
                      <tr className="bg-light-surface">
                        <td className="py-2.5 px-4 font-medium text-light-on-surface-muted">
                          Extras{' '}
                          <span className="text-label-sm font-normal ml-2">
                            (b 0, lb 4, w 6, nb 0)
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5" colSpan={4} />
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">
                          10
                        </td>
                      </tr>
                      <tr className="bg-light-surface-elevated/50 font-semibold">
                        <td className="py-3 px-4">
                          Total{' '}
                          <span className="text-label-sm text-light-on-surface-muted font-normal ml-2">
                            4 wickets • 20.0 overs • RR 9.30
                          </span>
                        </td>
                        <td className="py-3 px-2.5" colSpan={4} />
                        <td className="py-3 px-4 text-right font-mono text-mono-md font-bold">
                          186
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-3 border-t border-light-outline bg-light-surface text-body-sm">
                  <span className="text-label-sm font-semibold text-light-on-surface-muted uppercase mr-2">
                    Did Not Bat:
                  </span>
                  <span className="text-light-on-surface">
                    Axar Patel, Kuldeep Yadav, Arshdeep Singh, J. Bumrah
                  </span>
                </div>
              </section>
            </div>

            <aside className="lg:col-span-4 space-y-5">
              <section className="bg-light-surface-card border border-light-outline rounded-md shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-light-outline bg-light-surface-elevated/40 flex items-center justify-between">
                  <h3 className="font-display font-bold text-title-md text-light-on-surface">
                    Australia Bowling
                  </h3>
                </div>
                <div className="divide-y divide-light-outline text-body-sm tabular-nums">
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-medium">M. Starc</span>
                    <span className="font-mono text-mono-sm">4.0 • 39 • 2 • 9.75</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-medium">A. Zampa</span>
                    <span className="font-mono text-mono-sm">4.0 • 32 • 1 • 8.00</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-medium">P. Cummins</span>
                    <span className="font-mono text-mono-sm">4.0 • 41 • 1 • 10.25</span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between">
                    <span className="font-medium">J. Hazlewood</span>
                    <span className="font-mono text-mono-sm">4.0 • 34 • 0 • 8.50</span>
                  </div>
                </div>
              </section>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
