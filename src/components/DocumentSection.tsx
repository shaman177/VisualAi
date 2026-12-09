import React, { useEffect, useRef, useState } from "react";
import { Download, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { api } from "../api/endpoints";
import { ApiError } from "../api/client";
import type { DocumentItem, DocumentKind } from "../api/types";
import { formatBytes, formatDateTime } from "../utils/format";
import { Badge } from "./ui";

const KIND_LABELS: Record<DocumentKind, string> = {
  manual: "Manual",
  sop: "SOP",
  datasheet: "Datasheet",
  wiring: "Wiring diagram",
  other: "Other",
};

const ACCEPTED_EXT = [".pdf", ".docx", ".txt", ".md", ".png", ".jpg", ".jpeg"];
const MAX_BYTES = 25 * 1024 * 1024;

const STATUS_TONE: Record<string, "success" | "workorder" | "inspection" | "emergency" | "neutral"> = {
  ready: "success",
  processing: "workorder",
  pending: "inspection",
  failed: "emergency",
};

export const DocumentSection: React.FC<{
  assetTypeId?: number;
  typePartId?: number | null;
  plantId?: number;
  assetId?: number;
  sectionTitle: string;
  documents: DocumentItem[];
  onChanged: () => Promise<void>;
  readOnly?: boolean;
}> = ({
  assetTypeId,
  typePartId = null,
  plantId,
  assetId,
  sectionTitle,
  documents,
  onChanged,
  readOnly = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<DocumentKind>("manual");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDeletes, setPendingDeletes] = useState<Record<number, number>>({});

  useEffect(() => {
    return () => {
      // Flush pending deletes if navigating away
      Object.entries(pendingDeletes).forEach(([idStr, timer]) => {
        window.clearTimeout(timer);
        void api.deleteDocument(Number(idStr)).catch(() => {});
      });
    };
  }, [pendingDeletes]);

  const validateAndPickFile = (f: File | null) => {
    setFormError(null);
    if (!f) {
      setSelectedFile(null);
      return;
    }
    const lower = f.name.toLowerCase();
    if (!ACCEPTED_EXT.some((ext) => lower.endsWith(ext))) {
      setFormError("Only PDF, DOCX, TXT, MD, PNG, and JPG files are accepted.");
      return;
    }
    if (f.size > MAX_BYTES) {
      setFormError("File exceeds the 25 MB limit.");
      return;
    }
    setSelectedFile(f);
    if (!title.trim()) {
      setTitle(f.name.replace(/\.[^.]+$/, ""));
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!selectedFile) {
      setFormError("Choose a file to upload.");
      return;
    }
    if (!title.trim()) {
      setFormError("Enter a document title.");
      return;
    }

    setUploading(true);
    setProgress(0);
    try {
      if (plantId != null) {
        await api.uploadPlantDocument(
          plantId,
          { title: title.trim(), kind, file: selectedFile },
          setProgress
        );
      } else if (assetId != null) {
        await api.uploadAssetDocument(
          assetId,
          { title: title.trim(), kind, file: selectedFile },
          setProgress
        );
      } else if (assetTypeId != null) {
        await api.uploadDocument(
          assetTypeId,
          {
            title: title.trim(),
            kind,
            type_part_id: typePartId,
            file: selectedFile,
          },
          setProgress
        );
      }
      setTitle("");
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      toast.success("Document uploaded");
      await onChanged();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "We couldn't upload this document. Try again."
      );
    } finally {
      setUploading(false);
      setProgress(0);
    }
  };

  const handleDelete = (doc: DocumentItem) => {
    const timer = window.setTimeout(async () => {
      try {
        await api.deleteDocument(doc.id);
        setPendingDeletes((prev) => {
          const next = { ...prev };
          delete next[doc.id];
          return next;
        });
        await onChanged();
      } catch (err) {
        setPendingDeletes((prev) => {
          const next = { ...prev };
          delete next[doc.id];
          return next;
        });
        toast.error(err instanceof ApiError ? err.message : "Could not delete document.");
      }
    }, 4500);

    setPendingDeletes((prev) => ({ ...prev, [doc.id]: timer }));

    toast(`Deleted "${doc.title}"`, {
      action: {
        label: "Undo",
        onClick: () => {
          window.clearTimeout(timer);
          setPendingDeletes((prev) => {
            const next = { ...prev };
            delete next[doc.id];
            return next;
          });
          toast.success("Document restored");
        },
      },
    });
  };

  const visibleDocs = documents.filter((d) => !(d.id in pendingDeletes));

  return (
    <div className="panel">
      <div className="panel__head">
        <h3>{sectionTitle}</h3>
        <span className="muted tabular" style={{ fontSize: "var(--text-sm)" }}>
          {visibleDocs.length} document{visibleDocs.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="panel__body" style={{ display: "grid", gap: "var(--s-4)" }}>
        {!readOnly && (
          <form className="form" onSubmit={handleUpload}>
            {formError && (
              <div className="callout callout--danger" role="alert">
                {formError}
              </div>
            )}

            <div
              className="dropzone"
              data-dragging={dragging ? "true" : "false"}
              role="button"
              tabIndex={0}
              aria-label={`Choose or drop file for ${sectionTitle}`}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files?.[0] ?? null;
                validateAndPickFile(f);
              }}
            >
              <Upload size={18} style={{ color: "var(--coolant)" }} />
              <div style={{ fontWeight: 500 }}>
                {selectedFile
                  ? `${selectedFile.name} (${formatBytes(selectedFile.size)})`
                  : "Drop a file here, or click to browse"}
              </div>
              <div className="table__secondary">PDF, DOCX, TXT, MD, PNG, or JPG up to 25 MB</div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg"
                className="visually-hidden"
                onChange={(e) => validateAndPickFile(e.target.files?.[0] ?? null)}
              />
            </div>

            <div className="form form--two">
              <div className="field">
                <label className="field__label" htmlFor={`doc-title-${plantId ?? assetId ?? typePartId ?? "whole"}`}>
                  Title
                </label>
                <input
                  id={`doc-title-${plantId ?? assetId ?? typePartId ?? "whole"}`}
                  className="input"
                  placeholder="Pump service manual"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="field">
                <label className="field__label" htmlFor={`doc-kind-${plantId ?? assetId ?? typePartId ?? "whole"}`}>
                  Kind
                </label>
                <select
                  id={`doc-kind-${plantId ?? assetId ?? typePartId ?? "whole"}`}
                  className="select"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as DocumentKind)}
                >
                  <option value="manual">Manual</option>
                  <option value="sop">SOP</option>
                  <option value="datasheet">Datasheet</option>
                  <option value="wiring">Wiring diagram</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>

            {uploading && (
              <div className="meter">
                <div className="meter__head">
                  <span>Uploading...</span>
                  <span className="tabular">{progress}%</span>
                </div>
                <div className="meter__bar">
                  <div className="meter__fill" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="submit"
                className="btn btn--primary"
                disabled={uploading}
                aria-busy={uploading}
              >
                Upload document
              </button>
            </div>
          </form>
        )}

        {visibleDocs.length === 0 ? (
          <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
            No documents attached here yet.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Kind</th>
                  <th>Index status</th>
                  <th>Size</th>
                  <th>Uploaded</th>
                  <th className="table__actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleDocs.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <div className="table__primary">
                        {doc.title}{" "}
                        {doc.provenance === "synthetic" && (
                          <Badge tone="neutral">Synthetic</Badge>
                        )}
                      </div>
                      <div className="table__secondary">
                        {doc.file_name} {doc.revision ? `· v${doc.revision}` : ""}
                      </div>
                    </td>
                    <td>
                      <Badge tone="neutral">
                        {KIND_LABELS[doc.kind as DocumentKind] ?? doc.kind}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={STATUS_TONE[doc.status ?? "ready"] ?? "neutral"}>
                        {doc.status ?? "ready"}
                      </Badge>
                    </td>
                    <td className="tabular">{formatBytes(doc.size_bytes)}</td>
                    <td>{formatDateTime(doc.uploaded_at)}</td>
                    <td className="table__actions">
                      <div style={{ display: "inline-flex", gap: "var(--s-1)" }}>
                        <a
                          href={api.documentDownloadUrl(doc.id)}
                          className="btn btn--secondary"
                          download={doc.file_name}
                          aria-label={`Download ${doc.title}`}
                        >
                          <Download size={15} />
                          Download
                        </a>
                        {!readOnly && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--icon"
                            aria-label={`Delete ${doc.title}`}
                            onClick={() => handleDelete(doc)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
