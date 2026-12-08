import React, { useState } from "react";
import { Link } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Check, Copy, Lock, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { formatDateTime, formatRelativeTime } from "../utils/format";

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export const Breadcrumbs: React.FC<{ items: BreadcrumbItem[] }> = ({ items }) => (
  <nav className="breadcrumb" aria-label="Breadcrumb">
    {items.map((item, idx) => (
      <React.Fragment key={item.label}>
        {idx > 0 && <span aria-hidden="true">/</span>}
        {item.to ? <Link to={item.to}>{item.label}</Link> : <span>{item.label}</span>}
      </React.Fragment>
    ))}
  </nav>
);

export const PageHeader: React.FC<{
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
  breadcrumbs?: BreadcrumbItem[];
}> = ({ title, subtitle, actions, breadcrumbs }) => (
  <div style={{ marginBottom: "var(--s-5)" }}>
    {breadcrumbs && breadcrumbs.length > 0 && (
      <div style={{ marginBottom: "var(--s-2)" }}>
        <Breadcrumbs items={breadcrumbs} />
      </div>
    )}
    <div className="page-header" style={{ marginBottom: 0 }}>
      <div>
        <h1>{title}</h1>
        <p className="page-header__sub">{subtitle}</p>
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </div>
  </div>
);

export type BadgeTone = "emergency" | "workorder" | "inspection" | "success" | "neutral";

export const Badge: React.FC<{ tone?: BadgeTone; children: React.ReactNode }> = ({
  tone = "neutral",
  children,
}) => <span className={`badge badge--${tone}`}>{children}</span>;

export const IdChip: React.FC<{
  value: string;
  copyable?: boolean;
  lockedTooltip?: string;
}> = ({ value, copyable = false, lockedTooltip }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("ID copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  return (
    <span className="id-chip-wrap">
      <span className="id-chip">{value}</span>
      {lockedTooltip && (
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <span
              tabIndex={0}
              aria-label={lockedTooltip}
              style={{
                display: "inline-flex",
                alignItems: "center",
                color: "var(--steel-500)",
                cursor: "help",
              }}
            >
              <Lock size={13} />
            </span>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content className="popover" sideOffset={5} style={{ padding: "6px 10px", fontSize: "var(--text-xs)", maxWidth: 240, zIndex: 70 }}>
              {lockedTooltip}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      )}
      {copyable && (
        <button
          type="button"
          className="btn btn--ghost btn--icon"
          style={{ width: 26, height: 26 }}
          aria-label={`Copy ID ${value}`}
          onClick={handleCopy}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      )}
    </span>
  );
};

export const RelativeTime: React.FC<{ iso: string | null | undefined }> = ({ iso }) => {
  if (!iso) return <span className="muted">Never</span>;
  const exact = formatDateTime(iso);
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <span tabIndex={0} style={{ textDecoration: "underline dotted", textUnderlineOffset: 3 }}>
          {formatRelativeTime(iso)}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="popover" sideOffset={4} style={{ padding: "4px 8px", fontSize: "var(--text-xs)", zIndex: 70 }}>
          {exact}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
};

export const TableSkeleton: React.FC<{ rows?: number; cols?: number }> = ({
  rows = 5,
  cols = 5,
}) => (
  <div className="panel">
    <div style={{ padding: "var(--s-4)", display: "grid", gap: "var(--s-3)" }}>
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap: "var(--s-4)",
          }}
        >
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="skeleton" style={{ height: 16 }} />
          ))}
        </div>
      ))}
    </div>
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="panel">
    <div className="empty">
      <div className="empty__title">{title}</div>
      <p className="empty__desc">{description}</p>
      {action}
    </div>
  </div>
);

export const ErrorState: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div className="callout callout--danger" role="alert">
    <AlertCircle size={18} style={{ flex: "none", marginTop: 2 }} />
    <div style={{ display: "grid", gap: "var(--s-2)", flex: 1 }}>
      <div>{message}</div>
      {onRetry && (
        <div>
          <button type="button" className="btn btn--secondary" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
    </div>
  </div>
);

export const Pagination: React.FC<{
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}> = ({ page, pageSize, total, onPageChange }) => {
  if (total === 0) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="pager">
      <span className="tabular">
        Showing {start}–{end} of {total}
      </span>
      <div style={{ display: "flex", gap: "var(--s-2)" }}>
        <button
          type="button"
          className="btn btn--secondary"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  confirmTone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
}> = ({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmTone = "primary",
  busy = false,
  onConfirm,
}) => (
  <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className="dialog">
        <div className="dialog__head">
          <Dialog.Title asChild>
            <h2>{title}</h2>
          </Dialog.Title>
        </div>
        <div className="dialog__body">
          <Dialog.Description asChild>
            <p className="prose" style={{ color: "var(--steel-700)" }}>
              {description}
            </p>
          </Dialog.Description>
        </div>
        <div className="dialog__foot">
          <Dialog.Close asChild>
            <button type="button" className="btn btn--secondary" disabled={busy}>
              Cancel
            </button>
          </Dialog.Close>
          <button
            type="button"
            className={`btn ${confirmTone === "danger" ? "btn--danger" : "btn--primary"}`}
            disabled={busy}
            aria-busy={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
);
