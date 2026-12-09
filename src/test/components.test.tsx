import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CountdownText } from "../components/CountdownText";
import { FaultInjectorBar } from "../components/FaultInjectorBar";
import { AiAssistantDrawer } from "../components/AiAssistantDrawer";
import type { Rule } from "../api/types";

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("PlantGuard UI Components", () => {
  it("renders CountdownText for future and past deadlines", () => {
    const future = new Date(Date.now() + 2 * 3600 * 1000 + 120 * 1000).toISOString();
    const { rerender } = render(<CountdownText targetIso={future} prefix="SLA: " />);
    expect(screen.getByText(/SLA:/)).toBeInTheDocument();

    const past = new Date(Date.now() - 60 * 1000).toISOString();
    rerender(<CountdownText targetIso={past} />);
    expect(screen.getByText(/Deadline passed/i)).toBeInTheDocument();
  });

  it("renders FaultInjectorBar simulation actions and rule selector", () => {
    const rules: Rule[] = [
      {
        id: 1,
        org_id: 1,
        asset_id: 10,
        asset_name: "Booster Pump 1",
        asset_tag: "PUMP-1",
        asset_type_id: 2,
        type_part_id: 3,
        part_label: "Electric Motor",
        component_id: "electricMotor",
        name: "Motor Hot",
        response: "emergency",
        match: "all",
        sla_hours: 4,
        auto_approve_hours: null,
        notify_roles: ["technician"],
        is_enabled: true,
        created_by: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        conditions: [],
        summary_sentence: "pump_temperature > 85",
      },
    ];
    renderWithQuery(
      <FaultInjectorBar assetId={10} assetName="Booster Pump 1" rules={rules} />
    );
    expect(screen.getByRole("button", { name: /Step Telemetry/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Inject Fault/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /\+24h/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Select rule to breach/i)).toBeInTheDocument();
  });

  it("renders AiAssistantDrawer scoped prompt input", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "ignored" }), { status: 404 })
    );
    renderWithQuery(
      <AiAssistantDrawer
        assetId={null}
        assetName="Booster Pump 1"
        partLabel="Electric Motor"
      />
    );
    expect(screen.getByText(/PlantGuard AI Copilot/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Electric Motor SOPs/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ask/i })).toBeInTheDocument();
  });
});
