import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "../auth/AuthContext";

interface LiveEventPayload {
  event: string;
  data: Record<string, unknown>;
}

export function useLiveEvents(): void {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!user) return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/api/v1/ws/live`;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as LiveEventPayload;
          queryClient.invalidateQueries({ queryKey: ["telemetry"] });
          queryClient.invalidateQueries({ queryKey: ["alerts"] });
          queryClient.invalidateQueries({ queryKey: ["command-center"] });
          queryClient.invalidateQueries({ queryKey: ["approver"] });
          queryClient.invalidateQueries({ queryKey: ["technician"] });
          queryClient.invalidateQueries({ queryKey: ["audit-log"] });

          if (msg.event === "alert_created" && typeof msg.data?.title === "string") {
            toast.warning(`Live alert: ${msg.data.title}`);
          } else if (msg.event === "work_order_created" && typeof msg.data?.title === "string") {
            toast.info(`Work order created: ${msg.data.title}`);
          } else if (msg.event === "work_order_updated" && typeof msg.data?.status === "string") {
            toast.info(`Work order #${String(msg.data?.id ?? "")}: ${msg.data.status}`);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [user, queryClient]);
}
