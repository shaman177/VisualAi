import React, { useEffect, useState } from "react";

interface CountdownTextProps {
  targetIso: string | null;
  prefix?: string;
}

export const CountdownText: React.FC<CountdownTextProps> = ({
  targetIso,
  prefix = "",
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!targetIso) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [targetIso]);

  if (!targetIso) return <span>—</span>;

  const targetMs = new Date(targetIso).getTime();
  const diffSec = Math.floor((targetMs - nowMs) / 1000);

  if (diffSec <= 0) {
    return (
      <span style={{ color: "var(--danger)", fontWeight: 600 }}>
        {prefix}Deadline passed
      </span>
    );
  }

  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;

  return (
    <span style={{ fontVariantNumeric: "tabular-nums" }}>
      {prefix}
      {hrs}h {mins}m {secs}s
    </span>
  );
};
