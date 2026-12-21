import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Download, MessageSquareText, Sparkles, Upload } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PriorityBadge } from "../components/StatusBadge";
import { useSimulation } from "../context/SimulationContext";
import { api } from "../services/api";

const EXAMPLES = [
  "We urgently need drinking water and food for 200 people at the school shelter",
  "Bridge collapsed and power lines are down in the village",
  "Praying for everyone affected by the cyclone",
];

export default function MessageClassifier() {
  const { showNotice } = useSimulation();
  const [mlStatus, setMlStatus] = useState(null);
  const [text, setText] = useState(EXAMPLES[0]);
  const [singleResult, setSingleResult] = useState(null);
  const [batchData, setBatchData] = useState(null);
  const [csvFile, setCsvFile] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .getMlStatus()
      .then(setMlStatus)
      .catch(() => setMlStatus({ available: false, message: "Backend unreachable." }));
  }, []);

  const handleClassifySingle = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      const res = await api.classifyMessage(text);
      if (!res.available) {
        showNotice("error", res.message);
      } else {
        setSingleResult(res.result);
      }
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunSample = async () => {
    setBusy(true);
    try {
      const res = await api.classifySampleDataset();
      if (!res.available) showNotice("error", res.message);
      else setBatchData(res);
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadBatch = async (e) => {
    e.preventDefault();
    if (!csvFile) return;
    setBusy(true);
    try {
      const res = await api.classifyBatchCsv(csvFile);
      if (!res.available) showNotice("error", res.message);
      else setBatchData(res);
    } catch (err) {
      showNotice("error", err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    if (!batchData?.rows?.length) return;
    const headers = [
      "tweet",
      "event",
      "human_label",
      "ai_category",
      "confidence",
      "requires_review",
      "ml_priority",
    ];
    const lines = [
      headers.join(","),
      ...batchData.rows.map((r) =>
        headers
          .map((h) => `"${String(r[h] ?? "").replaceAll('"', '""')}"`)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "classified_messages.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border border-cmd-border/60 bg-cmd-surface px-4 py-2 rounded-sm">
        <div className="flex items-center gap-2">
          <MessageSquareText className="h-4 w-4 text-cmd-accent" />
          <h1 className="text-sm font-semibold">HumAID Disaster Message Classifier</h1>
          <span className="hidden md:inline text-[11px] text-cmd-muted">
            (Advisory triage classification only — not a verified medical or emergency assessment)
          </span>
        </div>
        <span
          className={`text-xs font-mono ${
            mlStatus?.available ? "text-cmd-success" : "text-cmd-warning"
          }`}
        >
          {mlStatus?.available ? "ML MODEL READY" : mlStatus?.message || "CHECKING ML..."}
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Single Message Classification */}
        <form
          onSubmit={handleClassifySingle}
          className="xl:col-span-6 border border-cmd-border bg-cmd-surface rounded-sm p-4 space-y-3 text-xs"
        >
          <div className="font-semibold">Classify Single Disaster Message</div>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((ex, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setText(ex)}
                className="px-2 py-1 border border-cmd-border bg-cmd-bg text-[11px] rounded-sm text-cmd-muted hover:text-cmd-text"
              >
                Example {idx + 1}
              </button>
            ))}
          </div>

          <textarea
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste a disaster tweet or distress report..."
            className="w-full border border-cmd-border bg-cmd-bg px-3 py-2 rounded-sm text-cmd-text"
          />

          <button
            type="submit"
            disabled={busy || !mlStatus?.available}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cmd-accent text-cmd-bg font-semibold rounded-sm disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Classify Message
          </button>

          {singleResult && (
            <div className="border border-cmd-border bg-cmd-elevated p-3 rounded-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{singleResult.label}</span>
                <PriorityBadge priority={singleResult.ml_priority} />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-cmd-muted">CONFIDENCE</span>
                  <span>{(singleResult.confidence * 100).toFixed(1)}%</span>
                </div>
                <div className="h-1.5 bg-cmd-bg rounded-sm overflow-hidden">
                  <div
                    className="h-full bg-cmd-accent"
                    style={{ width: `${Math.round(singleResult.confidence * 100)}%` }}
                  />
                </div>
              </div>
              <div
                className={`text-[11px] font-mono ${
                  singleResult.requires_review ? "text-cmd-warning" : "text-cmd-success"
                }`}
              >
                {singleResult.requires_review
                  ? "FLAGGED FOR HUMAN REVIEW (confidence < 60%)"
                  : "CONFIDENT PREDICTION"}
              </div>
            </div>
          )}
        </form>

        {/* Batch Dataset Evaluation */}
        <div className="xl:col-span-6 border border-cmd-border bg-cmd-surface rounded-sm p-4 space-y-3 text-xs">
          <div className="font-semibold">Batch Evaluation (HumAID Sample or Custom CSV)</div>
          <p className="text-cmd-muted">
            Evaluate the bundled 300-tweet HumAID sample or upload any CSV containing a{" "}
            <span className="font-mono text-cmd-text">tweet_text</span> column (optional{" "}
            <span className="font-mono text-cmd-text">class_label</span> for accuracy and confusion matrix).
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !mlStatus?.available}
              onClick={handleRunSample}
              className="px-3 py-1.5 border border-cmd-accent/40 bg-cmd-accent/15 text-cmd-accent font-medium rounded-sm hover:bg-cmd-accent/25 disabled:opacity-50"
            >
              Classify Bundled HumAID Sample
            </button>
          </div>
          <form onSubmit={handleUploadBatch} className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="file"
              accept=".csv"
              onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
              className="text-xs text-cmd-muted file:mr-2 file:py-1 file:px-2.5 file:rounded-sm file:border file:border-cmd-border file:bg-cmd-elevated file:text-cmd-text"
            />
            <button
              type="submit"
              disabled={!csvFile || busy || !mlStatus?.available}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-cmd-border bg-cmd-elevated rounded-sm disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              Classify CSV
            </button>
          </form>
        </div>
      </div>

      {batchData && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div className="border border-cmd-border bg-cmd-surface p-3 rounded-sm">
              <div className="text-[10px] font-mono uppercase text-cmd-muted">Classified</div>
              <div className="text-lg font-mono font-semibold">{batchData.total}</div>
            </div>
            <div className="border border-cmd-border bg-cmd-surface p-3 rounded-sm">
              <div className="text-[10px] font-mono uppercase text-cmd-muted">Review Flagged</div>
              <div className="text-lg font-mono font-semibold text-cmd-warning">
                {batchData.flagged_rate}%
              </div>
            </div>
            {batchData.has_labels && (
              <>
                <div className="border border-cmd-border bg-cmd-surface p-3 rounded-sm">
                  <div className="text-[10px] font-mono uppercase text-cmd-muted">Overall Acc</div>
                  <div className="text-lg font-mono font-semibold text-cmd-accent">
                    {batchData.accuracy}%
                  </div>
                </div>
                <div className="border border-cmd-border bg-cmd-surface p-3 rounded-sm">
                  <div className="text-[10px] font-mono uppercase text-cmd-muted">Confident Acc</div>
                  <div className="text-lg font-mono font-semibold text-cmd-success">
                    {batchData.confident_accuracy ?? "n/a"}%
                  </div>
                </div>
                <div className="border border-cmd-border bg-cmd-surface p-3 rounded-sm">
                  <div className="text-[10px] font-mono uppercase text-cmd-muted">Flagged Acc</div>
                  <div className="text-lg font-mono font-semibold text-cmd-muted">
                    {batchData.flagged_accuracy ?? "n/a"}%
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <div className="border border-cmd-border bg-cmd-surface p-3.5 rounded-sm">
              <div className="text-xs font-semibold mb-2">Predicted Category Distribution</div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={batchData.category_distribution} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#263341" />
                    <XAxis type="number" tick={{ fill: "#94A3B8", fontSize: 10 }} />
                    <YAxis
                      dataKey="category"
                      type="category"
                      width={165}
                      tick={{ fill: "#94A3B8", fontSize: 10 }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#161F2A",
                        borderColor: "#263341",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="count" fill="#00C2A8" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {batchData.has_labels && batchData.confusion_labels?.length > 0 && (
              <div className="border border-cmd-border bg-cmd-surface p-3.5 rounded-sm overflow-auto">
                <div className="text-xs font-semibold mb-2">
                  Confusion Matrix (Human Label Rows × AI Category Cols)
                </div>
                <table className="text-[10px] font-mono border-collapse">
                  <thead>
                    <tr>
                      <th className="p-1 text-left text-cmd-muted">Human \ AI</th>
                      {batchData.confusion_labels.map((lbl) => (
                        <th key={lbl} className="p-1 text-cmd-muted max-w-[70px] truncate" title={lbl}>
                          {lbl.slice(0, 8)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {batchData.confusion_labels.map((h) => (
                      <tr key={h}>
                        <td className="p-1 text-cmd-muted truncate max-w-[110px]" title={h}>
                          {h.slice(0, 14)}
                        </td>
                        {batchData.confusion_labels.map((a) => {
                          const cell = batchData.confusion_matrix.find(
                            (c) => c.human_label === h && c.ai_category === a
                          );
                          const cnt = cell?.count ?? 0;
                          return (
                            <td
                              key={a}
                              className="p-1 text-center border border-cmd-border"
                              style={{
                                backgroundColor:
                                  cnt > 0
                                    ? `rgba(0, 194, 168, ${Math.min(0.75, 0.1 + cnt / 40)})`
                                    : "transparent",
                              }}
                            >
                              {cnt}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="border border-cmd-border bg-cmd-surface rounded-sm overflow-hidden">
            <div className="flex items-center justify-between border-b border-cmd-border bg-cmd-elevated px-4 py-2 text-xs">
              <span className="font-semibold">Classified Rows ({batchData.rows.length})</span>
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-cmd-accent/40 bg-cmd-accent/15 text-cmd-accent rounded-sm text-[11px]"
              >
                <Download className="h-3.5 w-3.5" />
                Download CSV
              </button>
            </div>
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-cmd-border bg-cmd-bg text-[11px] font-mono uppercase text-cmd-muted">
                  <tr>
                    <th className="px-3 py-2">Tweet</th>
                    {batchData.has_labels && <th className="px-3 py-2">Human</th>}
                    <th className="px-3 py-2">AI Category</th>
                    <th className="px-3 py-2">Conf</th>
                    <th className="px-3 py-2">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cmd-border">
                  {batchData.rows.slice(0, 100).map((r, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1.5 max-w-md truncate">{r.tweet}</td>
                      {batchData.has_labels && (
                        <td className="px-3 py-1.5 text-cmd-muted">{r.human_label}</td>
                      )}
                      <td className="px-3 py-1.5">{r.ai_category}</td>
                      <td className="px-3 py-1.5 font-mono">{(r.confidence * 100).toFixed(0)}%</td>
                      <td className="px-3 py-1.5 font-mono text-[11px]">
                        {r.requires_review ? "REVIEW" : "OK"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
