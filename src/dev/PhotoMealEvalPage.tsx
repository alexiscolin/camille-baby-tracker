import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { format } from 'date-fns';
import { useFoods } from '../hooks/useFoods';
import { FOOD_SEED } from '../data/food-seed';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import { preparePhoto } from '../utils/photo-prep';
import {
  createRequestPacer, describeFileMismatches, parsePhotoEvalExpectations, scoreEvalCase, summarizeEval,
} from '../utils/voice-meal-eval';
import type { EvalCaseScore } from '../utils/voice-meal-eval';
import { EvalReportView, type EvalReport, type EvalRow } from './EvalReportView';

/**
 * Dev-only: runs photographed meals through the production path (`preparePhoto`
 * on each photo, `analysePhotos` on the case, `toVoiceDraft` with default
 * amounts) and scores them. Registered in App.tsx only when
 * `import.meta.env.DEV`. Nothing is stored; the only network call is
 * `analysePhotos`.
 */

export function PhotoMealEvalPage({ familyId }: { familyId: string }) {
  const { foods, loading } = useFoods(familyId);
  const [photos, setPhotos] = useState<File[]>([]);
  const [expectationsFile, setExpectationsFile] = useState<File | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [report, setReport] = useState<EvalReport | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  const onPhotos = (e: ChangeEvent<HTMLInputElement>) => setPhotos(Array.from(e.target.files ?? []));
  const onExpectations = (e: ChangeEvent<HTMLInputElement>) => setExpectationsFile(e.target.files?.[0] ?? null);

  async function run() {
    if (!expectationsFile) return;
    setRunning(true);
    setFatal(null);
    setReport(null);
    try {
      const expectations = parsePhotoEvalExpectations(await expectationsFile.text());
      const { analysePhotos } = await import('../services/photo-meal-ai');
      const catalog = buildCatalog(foods, FOOD_SEED);
      const catalogLines = formatCatalogLines(catalog);
      const picked = new Map(photos.map((f) => [f.name, f]));
      const { missing, notes } = describeFileMismatches(expectations.flatMap((e) => e.files), photos.map((f) => f.name));

      const rows: EvalRow[] = [];
      const scores: EvalCaseScore[] = [];
      const latencies: number[] = [];
      const promptTokens: number[] = [];
      let errors = 0;
      const summarize = () => summarizeEval(scores, latencies, { errors, missing: missing.length }, promptTokens);
      // A case runs only with all its photos: a missing one is reported as missing, never sent short.
      const cases = expectations.filter((e) => e.files.every((name) => picked.has(name)));
      // One at a time, and each start at least 6.5 s after the previous one: the per-user limit
      // is 10 requests a minute, and a fast answer would otherwise start the next request at once.
      const pace = createRequestPacer();

      for (const [i, expected] of cases.entries()) {
        const name = expected.files.join(' + ');
        setProgress(`${i + 1} / ${cases.length}: ${name}`);
        try {
          await pace();
          // What the parent waits for: preparing the photos, then the request.
          const started = performance.now();
          const prepared: Blob[] = [];
          for (const [n, file] of expected.files.entries()) prepared.push(await preparePhoto(picked.get(file)!, n + 1));
          const { response: res, usage } = await analysePhotos(prepared, catalogLines);
          const latencyMs = Math.round(performance.now() - started);
          const now = new Date();
          const draft = toVoiceDraft(res, {
            catalog, existingFoodIds: [], capacity: 12, allowSlotTime: true,
            formDay: format(now, 'yyyy-MM-dd'), formTime: format(now, 'HH:mm'), now, saidAt: now, defaultAmounts: true,
          });
          const score = scoreEvalCase(expected, res, draft, catalog);
          scores.push(score);
          latencies.push(latencyMs);
          if (usage) promptTokens.push(usage.promptTokens);
          rows.push({
            file: name, score, latencyMs, transcript: res.transcript, promptTokens: usage?.promptTokens,
            labelAllergens: res.labelAllergens,
            ready: draft.ready.map((r) => `${r.foodId} ${r.quantity}${r.unit}${r.acceptance ? ` ${r.acceptance}` : ''}`),
            questions: draft.questions.map((q) => `${q.heard}: ${q.pick?.choices.map((c) => c.foodId).join(' / ') ?? q.food?.foodId ?? ''}`),
          });
        } catch (err) {
          errors++;
          rows.push({ file: name, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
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
      <h1>Photo meal eval (dev only)</h1>
      <p>Runs each case (its photos, in order) through the production path, one at a time, 6.5 s apart. Nothing is stored.</p>
      <p>
        <label>Photos <input type="file" accept="image/*" multiple onChange={onPhotos} /></label>
      </p>
      <p>
        <label>photo-expectations.json <input type="file" accept="application/json,.json" onChange={onExpectations} /></label>
      </p>
      <button type="button" onClick={run} disabled={running || loading || !expectationsFile || photos.length === 0}>
        {running ? 'Running…' : loading ? 'Loading foods…' : 'Run'}
      </button>
      {progress && <p>{progress}</p>}
      {fatal && <p role="alert">Error: {fatal}</p>}

      {report && <EvalReportView report={report} kind="photo" />}
    </div>
  );
}
