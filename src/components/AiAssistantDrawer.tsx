import React, { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Bot, Cpu, FileText, Send, Sparkles } from "lucide-react";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { AiChatResponse } from "../api/types";
import { Badge } from "./ui";

const chatSchema = z.object({
  question: z.string().trim().min(2, "Ask a question (at least 2 characters)."),
});

type ChatForm = z.infer<typeof chatSchema>;

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  response?: AiChatResponse;
}

interface AiAssistantDrawerProps {
  assetId?: number | null;
  assetName?: string;
  componentId?: string | null;
  typePartId?: number | null;
  partLabel?: string | null;
}

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  assetId = null,
  assetName,
  componentId = null,
  typePartId = null,
  partLabel = null,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const drawerQuery = useQuery({
    queryKey: ["ai", "part-drawer", assetId, componentId],
    queryFn: () => api.getPartDrawer(assetId!, componentId),
    enabled: assetId !== null && Number.isFinite(assetId),
  });

  const form = useForm<ChatForm>({
    resolver: zodResolver(chatSchema),
    mode: "onBlur",
  });

  const chatMut = useMutation({
    mutationFn: (question: string) =>
      api.aiChat({
        question,
        asset_id: assetId ?? undefined,
        type_part_id: typePartId ?? drawerQuery.data?.type_part_id ?? undefined,
      }),
    onSuccess: (res, question) => {
      setMessages((prev) => [
        ...prev,
        { role: "user", text: question },
        { role: "assistant", text: res.answer, response: res },
      ]);
      form.reset();
    },
  });

  const scopeLabel = partLabel
    ? `${assetName ?? "Machine"} · ${partLabel}`
    : assetName
      ? `${assetName} · Whole machine`
      : "Organization Knowledge Base";

  return (
    <div className="panel panel__body" style={{ display: "grid", gap: "var(--s-3)" }}>
      <div className="section-head" style={{ gap: "var(--s-2)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--s-2)" }}>
          <Bot size={18} style={{ color: "var(--coolant)" }} />
          <div>
            <h4 style={{ margin: 0 }}>PlantGuard AI Copilot</h4>
            <div className="table__secondary">Scoped to: {scopeLabel}</div>
          </div>
        </div>
        {drawerQuery.data?.ai_summary && (
          <Badge tone={drawerQuery.data.ai_summary.used_fallback ? "neutral" : "success"}>
            <Sparkles size={11} style={{ marginRight: 4 }} />
            {drawerQuery.data.ai_summary.badge}
          </Badge>
        )}
      </div>

      {drawerQuery.isLoading && assetId !== null && (
        <div className="table__secondary">Loading part manuals &amp; past breakdown context…</div>
      )}

      {drawerQuery.data && (
        <div
          style={{
            padding: "var(--s-2) var(--s-3)",
            borderRadius: "var(--r-md)",
            background: "var(--bg-subtle)",
            border: "1px solid var(--line)",
            display: "grid",
            gap: "var(--s-2)",
            fontSize: "var(--text-sm)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <span style={{ fontWeight: 600 }}>
              <Cpu size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
              Part Context ({drawerQuery.data.documents.length} doc(s), {drawerQuery.data.past_repairs.length} past repair(s))
            </span>
          </div>
          {!drawerQuery.data.ai_summary.abstained && (
            <div style={{ color: "var(--text-muted)", whiteSpace: "pre-line" }}>
              {drawerQuery.data.ai_summary.answer}
            </div>
          )}
        </div>
      )}

      {messages.length > 0 && (
        <div
          style={{
            display: "grid",
            gap: "var(--s-2)",
            maxHeight: 280,
            overflowY: "auto",
            padding: "var(--s-1)",
          }}
        >
          {messages.map((m, idx) => (
            <div
              key={idx}
              style={{
                padding: "var(--s-2) var(--s-3)",
                borderRadius: "var(--r-md)",
                background: m.role === "user" ? "#f1f5f9" : "#f8fafc",
                border: "1px solid var(--line)",
                display: "grid",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: "var(--text-xs)", fontWeight: 700, textTransform: "uppercase" }}>
                  {m.role === "user" ? "You" : "PlantGuard Copilot"}
                </span>
                {m.response && (
                  <Badge tone={m.response.abstained ? "workorder" : m.response.used_fallback ? "neutral" : "success"}>
                    {m.response.badge} ({m.response.provider})
                  </Badge>
                )}
              </div>
              <div style={{ fontSize: "var(--text-sm)", whiteSpace: "pre-line" }}>{m.text}</div>
              {m.response && m.response.citations.length > 0 && (
                <div style={{ display: "grid", gap: 4, marginTop: 4 }}>
                  <div style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--text-muted)" }}>
                    Citations:
                  </div>
                  {m.response.citations.map((c) => (
                    <a
                      key={c.chunk_id}
                      href={api.documentDownloadUrl(c.document_id)}
                      style={{
                        fontSize: "var(--text-xs)",
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                    >
                      <FileText size={12} />
                      [Doc #{c.document_id}] {c.document_title} ({c.scope}, p.{c.page ?? 1} · {c.section ?? "General"})
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {chatMut.isError && (
        <div className="field__error">
          {chatMut.error instanceof ApiError
            ? chatMut.error.message
            : "AI request failed."}
        </div>
      )}

      <form
        onSubmit={form.handleSubmit((values) => chatMut.mutate(values.question))}
        style={{ display: "flex", gap: "var(--s-2)", alignItems: "flex-start" }}
      >
        <div style={{ flex: 1 }}>
          <input
            type="text"
            className="input"
            placeholder={
              partLabel
                ? `Ask about ${partLabel} SOPs, fault codes, or past fixes…`
                : "Ask scoped manuals, SOPs, or repair history…"
            }
            aria-label="Ask PlantGuard AI Copilot"
            {...form.register("question")}
          />
          {form.formState.errors.question && (
            <span className="field__error">{form.formState.errors.question.message}</span>
          )}
        </div>
        <button
          type="submit"
          className="btn btn--primary"
          disabled={chatMut.isPending}
        >
          <Send size={14} />
          Ask
        </button>
      </form>
    </div>
  );
};
