import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BookOpen,
  Bot,
  ChevronDown,
  ChevronUp,
  FileText,
  Send,
  Trash2,
  User,
} from "lucide-react";
import MarkdownRenderer from "../components/MarkdownRenderer";
import { api } from "../services/api";

const SUGGESTED = [
  "What precautions should people take during a flood?",
  "How should families prepare an emergency kit?",
  "What should be done after an earthquake to stay safe?",
];

export default function KnowledgeAssistant() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [expandedPassages, setExpandedPassages] = useState({});
  const [ragStatus, setRagStatus] = useState(null);
  const scrollEndRef = useRef(null);

  useEffect(() => {
    api
      .getKnowledgeStatus()
      .then(setRagStatus)
      .catch(() => setRagStatus(null));
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const sendQuestion = async (questionText) => {
    const q = questionText.trim();
    if (!q || loading) return;

    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setInput("");
    setLoading(true);
    try {
      const res = await api.askKnowledge(q);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.answer,
          sources: res.sources || [],
          passages: res.passages || [],
          notice: res.notice,
          usedLlm: res.used_llm,
          available: res.available,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", error: err.message || "Failed to query Knowledge Assistant." },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      className="flex flex-col gap-2.5 h-[calc(100vh-4rem)] max-w-5xl mx-auto"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border border-cmd-border/60 bg-cmd-surface px-4 py-2 rounded-sm shrink-0">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-cmd-accent" />
          <div>
            <h1 className="text-sm font-semibold leading-tight">
              Disaster Knowledge Assistant
            </h1>
            <p className="text-[11px] text-cmd-muted">
              Grounded in official cyclone, flood, earthquake, and preparedness PDFs
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {ragStatus && (
            <span
              className={`px-2 py-0.5 text-[10px] font-mono rounded-sm ${
                ragStatus.groq_configured
                  ? "bg-cmd-success/15 text-cmd-success"
                  : "bg-cmd-warning/15 text-cmd-warning"
              }`}
            >
              {ragStatus.groq_configured ? "GROQ LLM CONNECTED" : "PASSAGE FALLBACK"}
            </span>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-cmd-elevated rounded-sm text-xs text-cmd-muted hover:text-cmd-text"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-1.5 shrink-0">
        {SUGGESTED.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => sendQuestion(q)}
            className="px-2.5 py-1 bg-cmd-surface border border-cmd-border/60 hover:border-cmd-accent/50 rounded-sm text-xs text-cmd-muted hover:text-cmd-text transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Conversation Feed */}
      <div className="flex-1 overflow-y-auto border border-cmd-border/60 bg-cmd-surface rounded-sm p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-xs text-cmd-muted space-y-2.5">
            <div className="h-10 w-10 rounded-sm bg-cmd-accent/10 flex items-center justify-center text-cmd-accent">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="max-w-md leading-relaxed">
              Ask operational preparedness, triage, or safety questions. Answers cite exact
              document pages from <span className="font-mono text-cmd-text">documents/</span> and
              automatically fall back to extracted passages when Groq is offline.
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex gap-2.5 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              {msg.role === "assistant" && (
                <div className="h-7 w-7 rounded-sm bg-cmd-accent/15 text-cmd-accent flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="h-4 w-4" />
                </div>
              )}

              <div
                className={`max-w-[82%] rounded-sm px-3.5 py-2.5 text-xs space-y-2 ${
                  msg.role === "user"
                    ? "bg-cmd-accent/15 border border-cmd-accent/35 text-cmd-text"
                    : "bg-cmd-elevated/85 border border-cmd-border/60 text-cmd-text"
                }`}
              >
                {msg.error ? (
                  <div className="text-cmd-critical">{msg.error}</div>
                ) : (
                  <>
                    {msg.notice && (
                      <div className="bg-cmd-warning/10 border border-cmd-warning/30 text-cmd-warning px-2.5 py-1.5 rounded-sm text-[11px]">
                        {msg.notice}
                      </div>
                    )}

                    {msg.role === "assistant" ? (
                      <MarkdownRenderer content={msg.content} />
                    ) : (
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                    )}

                    {msg.sources?.length > 0 && (
                      <div className="pt-2 border-t border-cmd-border/50 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <FileText className="h-3 w-3 text-cmd-accent shrink-0" />
                          {msg.sources.map((s, si) => (
                            <span
                              key={si}
                              className="px-1.5 py-0.5 bg-cmd-bg rounded-sm font-mono text-[10px] text-cmd-accent"
                            >
                              {s.source} · p.{s.page}
                            </span>
                          ))}
                        </div>

                        {msg.passages?.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPassages((prev) => ({
                                  ...prev,
                                  [idx]: !prev[idx],
                                }))
                              }
                              className="inline-flex items-center gap-1 text-[11px] text-cmd-muted hover:text-cmd-text"
                            >
                              {expandedPassages[idx] ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                              {expandedPassages[idx] ? "Hide" : "Inspect"} retrieved passages (
                              {msg.passages.length})
                            </button>

                            {expandedPassages[idx] && (
                              <div className="mt-2 space-y-2">
                                {msg.passages.map((p, pi) => (
                                  <div
                                    key={pi}
                                    className="bg-cmd-bg p-2.5 rounded-sm text-[11px] space-y-1"
                                  >
                                    <div className="font-mono text-cmd-path">
                                      {p.source}, p. {p.page} (score {Number(p.score).toFixed(2)})
                                    </div>
                                    <div className="text-cmd-muted leading-relaxed">{p.text}</div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {msg.role === "user" && (
                <div className="h-7 w-7 rounded-sm bg-cmd-elevated text-cmd-muted flex items-center justify-center shrink-0 mt-0.5">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-2 text-xs font-mono text-cmd-accent animate-pulse">
            <Bot className="h-4 w-4" />
            RETRIEVING DISASTER GUIDELINES...
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Input Dock */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
        className="flex gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about flood safety, earthquake triage, emergency kits..."
          className="flex-1 border border-cmd-border/70 bg-cmd-surface px-3.5 py-2 rounded-sm text-xs text-cmd-text focus:outline-none focus:border-cmd-accent"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-cmd-accent text-cmd-bg font-semibold text-xs rounded-sm hover:bg-cmd-accent/90 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          Ask
        </button>
      </form>
    </motion.div>
  );
}
