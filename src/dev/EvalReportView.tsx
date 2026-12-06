import { format } from 'date-fns';
import type { EvalCaseScore, EvalSummary } from '../utils/voice-meal-eval';

/** Dev-only: the report both eval pages show and download. */

export interface EvalRow {
  /** The recording, or the photos of one case joined with « + ». */
  file: string;
  score?: EvalCaseScore;
  latencyMs?: number;
  transcript?: string;
  ready?: string[];
  questions?: string[];
  /** Photos only: prompt tokens (images included) and the label allergens read. */
  promptTokens?: number;
  labelAllergens?: string[];
  error?: string;
}

export interface EvalReport { summary: EvalSummary; rows: EvalRow[]; notes: string[] }

export type EvalKind = 'voice' | 'photo';

function pct(rate: number | null): string {
  return rate === null ? 'n/a' : `${Math.round(rate * 100)}%`;
}

function headline(s: EvalSummary): string {
  if (s.wrongReady > 0 || s.extraReady > 0) return `FAIL: ${s.wrongReady} wrong, ${s.extraReady} extra ready rows`;
  if (s.pass) return 'PASS: no wrong or extra ready row';
  return `INCOMPLETE: ${s.cases} scored, ${s.errors} errored, ${s.missing} files missing`;
}

function downloadJson(report: EvalReport, kind: EvalKind) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${kind}-eval-${format(new Date(), 'yyyyMMdd-HHmmss')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

const cell = { border: '1px solid #999', padding: 4 } as const;

export function EvalReportView({ report, kind }: { report: EvalReport; kind: EvalKind }) {
  const { summary } = report;
  const photo = kind === 'photo';
  const headers = [
    photo ? 'Photos' : 'File', photo ? 'Read' : 'Heard', 'Ready', 'Questions',
    'ok / wrong / variant / asked / missed / extra', ...(photo ? ['Label allergens', 'Tokens'] : []), 'ms',
  ];
  return (
    <>
      <h2 style={{ color: summary.pass ? 'green' : 'crimson' }}>{headline(summary)}</h2>
      <ul>
        <li>Cases scored: {summary.cases} (errors {summary.errors}, files missing {summary.missing})</li>
        <li>Variant miss rate: {pct(summary.variantMissRate)}</li>
        <li>Amount accuracy: {pct(summary.amountAccuracy)}</li>
        <li>Acceptance accuracy: {pct(summary.acceptanceAccuracy)}</li>
        {!photo && <li>When accuracy: {pct(summary.whenAccuracy)}</li>}
        <li>Questions per meal: {summary.questionsPerMeal.toFixed(2)}</li>
        {!photo && <li>Reaction mentions: {summary.reactionRight} / {summary.reactionTotal} right</li>}
        {photo && <li>Label allergens: {pct(summary.labelRecall)} read, {summary.labelFalse} not on the label</li>}
        {photo && <li>Label values (iron, piece weight, allergens, no label where none belongs): {pct(summary.productAccuracy)} right</li>}
        {photo && <li>Prompt tokens per case: {summary.promptTokensPerCase === null ? 'n/a' : Math.round(summary.promptTokensPerCase)}</li>}
        <li>Latency p50 / p95: {summary.p50LatencyMs} / {summary.p95LatencyMs} ms</li>
      </ul>
      {report.notes.map((n) => <p key={n}>{n}</p>)}
      <button type="button" onClick={() => downloadJson(report, kind)}>Download report (JSON)</button>
      <table style={{ borderCollapse: 'collapse', marginTop: 12 }}>
        <thead>
          <tr>{headers.map((h) => <th key={h} style={{ ...cell, textAlign: 'left' }}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {report.rows.map((r, i) => (
            <tr key={`${i}-${r.file}`} style={{ background: r.error || r.score?.wrongReady || r.score?.extraReady ? '#fdd' : undefined }}>
              <td style={cell}>{r.file}</td>
              <td style={cell}>{r.error ?? r.transcript}</td>
              <td style={cell}>{r.ready?.join('; ')}</td>
              <td style={cell}>{r.questions?.join('; ')}</td>
              <td style={cell}>
                {r.score && [r.score.correct, r.score.wrongReady, r.score.variantMiss, r.score.asked, r.score.missed, r.score.extraReady].join(' / ')}
              </td>
              {photo && (
                <td style={cell}>
                  {r.labelAllergens?.join(', ')}
                  {r.score && r.score.labelExpected > 0 && ` (${r.score.labelRight}/${r.score.labelExpected}, ${r.score.labelFalse} not on label)`}
                </td>
              )}
              {photo && <td style={cell}>{r.promptTokens}</td>}
              <td style={cell}>{r.latencyMs}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
