import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { format } from 'date-fns';
import { useFoods } from '../hooks/useFoods';
import { FOOD_SEED } from '../data/food-seed';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import {
  createRequestPacer, describeFileMismatches, evalAudioMime, parseEvalExpectations, scoreEvalCase, summarizeEval,
} from '../utils/voice-meal-eval';
import type { EvalCaseScore, EvalSummary } from '../utils/voice-meal-eval';

/**
 * Dev-only: runs recorded meal descriptions through the production path
 * (`analyseMeal` + `toVoiceDraft`) and scores them. Registered in App.tsx only
 * when `import.meta.env.DEV`. Nothing is stored; the only network call is
 * `analyseMeal`.
 */

interface EvalRow {
  file: string;
  score?: EvalCaseScore;
  latencyMs?: number;
  transcript?: string;
  ready?: string[];
  questions?: string[];
  error?: string;
}

interface EvalReport { summary: EvalSummary; rows: EvalRow[]; notes: string[] }

function pct(rate: number | null): string {
  return rate === null ? 'n/a' : `${Math.round(rate * 100)}%`;
}

function headline(s: EvalSummary): string {
  if (s.wrongReady > 0 || s.extraReady > 0) return `FAIL: ${s.wrongReady} wrong, ${s.extraReady} extra ready rows`;
  if (s.pass) return 'PASS: no wrong or extra ready row';
  return `INCOMPLETE: ${s.cases} scored, ${s.errors} errored, ${s.missing} files missing`;
}

function downloadJson(report: EvalReport) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `voice-eval-${format(new Date(), 'yyyyMMdd-HHmmss')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function VoiceMealEvalPage({ familyId }: { familyId: string }) {
  const { foods, loading } = useFoods(familyId);
  const [audio, setAudio] = useState<File[]>([]);
  const [expectationsFile, setExpectationsFile] = useState<File | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [report, setReport] = useState<EvalReport | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  const onAudio = (e: ChangeEvent<HTMLInputElement>) => setAudio(Array.from(e.target.files ?? []));
  const onExpectations = (e: ChangeEvent<HTMLInputElement>) => setExpectationsFile(e.target.files?.[0] ?? null);

  async function run() {
    if (!expectationsFile) return;
    setRunning(true);
    setFatal(null);
    setReport(null);
    try {
      const expectations = parseEvalExpectations(await expectationsFile.text());
      const { analyseMeal } = await import('../services/voice-meal-ai');
      const catalog = buildCatalog(foods, FOOD_SEED);
      const catalogLines = formatCatalogLines(catalog);
      const picked = new Map(audio.map((f) => [f.name, f]));
      const { missing, notes } = describeFileMismatches(expectations.map((e) => e.file), audio.map((f) => f.name));

      const rows: EvalRow[] = [];
      const scores: EvalCaseScore[] = [];
      const latencies: number[] = [];
      let errors = 0;
      const summarize = () => summarizeEval(scores, latencies, { errors, missing: missing.length });
      const cases = expectations.filter((e) => picked.has(e.file));
      // One at a time, and each start at least 6.5 s after the previous one: the per-user limit
      // is 10 requests a minute, and a fast answer would otherwise start the next request at once.
      const pace = createRequestPacer();

      for (const [i, expected] of cases.entries()) {
        setProgress(`${i + 1} / ${cases.length}: ${expected.file}`);
        const file = picked.get(expected.file)!;
        const mimeType = evalAudioMime(file);
        if (!mimeType) {
          errors++;
          rows.push({ file: expected.file, error: `Unsupported audio type "${file.type}"` });
          continue;
        }
        try {
          await pace();
          const started = performance.now();
          const res = await analyseMeal({ kind: 'audio', blob: file, mimeType }, catalogLines);
          const latencyMs = Math.round(performance.now() - started);
          const now = new Date();
          const draft = toVoiceDraft(res, {
            catalog, existingFoodIds: [], capacity: 12, allowSlotTime: true,
            formDay: format(now, 'yyyy-MM-dd'), formTime: format(now, 'HH:mm'), now, saidAt: now,
          });
          const score = scoreEvalCase(expected, res, draft, catalog);
          scores.push(score);
          latencies.push(latencyMs);
          rows.push({
            file: expected.file, score, latencyMs, transcript: res.transcript,
            ready: draft.ready.map((r) => `${r.foodId} ${r.quantity}${r.unit}${r.acceptance ? ` ${r.acceptance}` : ''}`),
            questions: draft.questions.map((q) => `${q.heard}: ${q.pick?.choices.map((c) => c.foodId).join(' / ') ?? q.food?.foodId ?? ''}`),
          });
        } catch (err) {
          errors++;
          rows.push({ file: expected.file, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
        }
        setReport({ summary: summarize(), rows: [...rows], notes });
      }
      setReport({ summary: summarize(), rows, notes });
    } catch (err) {
      setFatal(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
      setProgress('');
    }
  }

  return (
    <div style={{ padding: 16, fontFamily: 'monospace', fontSize: 13 }}>
      <h1>Voice meal eval (dev only)</h1>
      <p>Runs each recording through the production path, one at a time, 6.5 s apart. Nothing is stored.</p>
      <p>
        <label>Audio files <input type="file" accept="audio/*,.m4a" multiple onChange={onAudio} /></label>
      </p>
      <p>
        <label>expectations.json <input type="file" accept="application/json,.json" onChange={onExpectations} /></label>
      </p>
      <button type="button" onClick={run} disabled={running || loading || !expectationsFile || audio.length === 0}>
        {running ? 'Running…' : loading ? 'Loading foods…' : 'Run'}
      </button>
      {progress && <p>{progress}</p>}
      {fatal && <p role="alert">Error: {fatal}</p>}

      {report && (
        <>
          <h2 style={{ color: report.summary.pass ? 'green' : 'crimson' }}>
            {headline(report.summary)}
          </h2>
          <ul>
            <li>Cases scored: {report.summary.cases} (errors {report.summary.errors}, files missing {report.summary.missing})</li>
            <li>Variant miss rate: {pct(report.summary.variantMissRate)}</li>
            <li>Amount accuracy: {pct(report.summary.amountAccuracy)}</li>
            <li>Acceptance accuracy: {pct(report.summary.acceptanceAccuracy)}</li>
            <li>When accuracy: {pct(report.summary.whenAccuracy)}</li>
            <li>Questions per meal: {report.summary.questionsPerMeal.toFixed(2)}</li>
            <li>Reaction mentions: {report.summary.reactionRight} / {report.summary.reactionTotal} right</li>
            <li>Latency p50 / p95: {report.summary.p50LatencyMs} / {report.summary.p95LatencyMs} ms</li>
          </ul>
          {report.notes.map((n) => <p key={n}>{n}</p>)}
          <button type="button" onClick={() => downloadJson(report)}>Download report (JSON)</button>
          <table style={{ borderCollapse: 'collapse', marginTop: 12 }}>
            <thead>
              <tr>
                {['File', 'Heard', 'Ready', 'Questions', 'ok / wrong / variant / asked / missed / extra', 'ms'].map((h) => (
                  <th key={h} style={{ border: '1px solid #999', padding: 4, textAlign: 'left' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r, i) => (
                <tr key={`${i}-${r.file}`} style={{ background: r.error || r.score?.wrongReady || r.score?.extraReady ? '#fdd' : undefined }}>
                  <td style={{ border: '1px solid #999', padding: 4 }}>{r.file}</td>
                  <td style={{ border: '1px solid #999', padding: 4 }}>{r.error ?? r.transcript}</td>
                  <td style={{ border: '1px solid #999', padding: 4 }}>{r.ready?.join('; ')}</td>
                  <td style={{ border: '1px solid #999', padding: 4 }}>{r.questions?.join('; ')}</td>
                  <td style={{ border: '1px solid #999', padding: 4 }}>
                    {r.score && [r.score.correct, r.score.wrongReady, r.score.variantMiss, r.score.asked, r.score.missed, r.score.extraReady].join(' / ')}
                  </td>
                  <td style={{ border: '1px solid #999', padding: 4 }}>{r.latencyMs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
