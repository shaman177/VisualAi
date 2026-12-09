import hashlib
import logging
import math
from pathlib import Path
import re
from typing import Any
import httpx
import numpy as np
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.ai_router import LLMResponse, ai_router
from app.config import get_settings
from app.database import SessionLocal, is_pgvector_active
from app.models import Asset, DocChunk, Document, TypePart, WorkOrder

logger = logging.getLogger("plantguard.rag")

EMBEDDING_DIM = 768
_STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does",
    "for", "from", "how", "i", "if", "in", "is", "it", "of", "on", "or",
    "should", "tell", "that", "the", "this", "to", "what", "when", "where",
    "which", "who", "why", "with", "you", "your", "me", "my", "about",
}


def _tokenize(value: str) -> list[str]:
    return re.findall(r"[a-z0-9][a-z0-9\-_.]*", value.lower())


def _deterministic_embed(text_val: str, dim: int = EMBEDDING_DIM) -> list[float]:
    vec = [0.0] * dim
    tokens = _tokenize(text_val)
    if not tokens:
        vec[0] = 1.0
        return vec
    features: list[str] = []
    for tok in tokens:
        features.append(f"t:{tok}")
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                features.append(f"g:{tok[i:i+3]}")
    for feat in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        weight = 2.0 if feat.startswith("t:") else 0.7
        vec[idx] += sign * weight
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def embed_texts(texts: list[str]) -> tuple[list[list[float]], str, int]:
    """Embed texts via Ollama nomic-embed-text (768d) with deterministic hash fallback."""
    if not texts:
        return [], "deterministic-hash-768", EMBEDDING_DIM
    settings = get_settings()
    base = settings.OLLAMA_BASE_URL.rstrip("/")
    model_name = settings.OLLAMA_EMBED_MODEL
    try:
        with httpx.Client(timeout=2.0) as client:
            resp = client.post(
                f"{base}/api/embed",
                json={"model": model_name, "input": texts},
            )
            resp.raise_for_status()
            data = resp.json()
            vectors = data.get("embeddings") or []
            if len(vectors) == len(texts) and all(len(v) == EMBEDDING_DIM for v in vectors):
                return vectors, model_name, EMBEDDING_DIM
    except Exception as exc:
        logger.debug("Ollama embedding unavailable (%s); using deterministic 768d fallback.", exc.__class__.__name__)

    return [_deterministic_embed(t) for t in texts], "deterministic-hash-768", EMBEDDING_DIM


def chunk_markdown_structured(
    md_text: str,
    *,
    page: int | None = 1,
    max_chars: int = 900,
) -> list[dict[str, Any]]:
    """Split markdown into section-aware chunks while keeping table headers with rows."""
    lines = md_text.splitlines()
    chunks: list[dict[str, Any]] = []
    current_section = "Overview"
    buf: list[str] = []
    table_header: list[str] = []

    def flush_buf() -> None:
        nonlocal buf
        joined = "\n".join(buf).strip()
        if joined:
            chunks.append(
                {
                    "section": current_section[:250],
                    "page": page,
                    "chunk_text": joined,
                }
            )
        buf = []

    i = 0
    while i < len(lines):
        line = lines[i]
        heading_match = re.match(r"^(#{1,4})\s+(.+?)\s*$", line)
        if heading_match:
            flush_buf()
            table_header = []
            current_section = heading_match.group(2).strip()
            buf.append(line)
            i += 1
            continue

        is_table_line = line.strip().startswith("|") and "|" in line.strip()[1:]
        if (
            is_table_line
            and not table_header
            and i + 1 < len(lines)
            and re.match(r"^\s*\|[\s:\-\|]+\|\s*$", lines[i + 1])
        ):
            table_header = [line, lines[i + 1]]
        elif not is_table_line:
            table_header = []

        projected = sum(len(x) + 1 for x in buf) + len(line) + 1
        if projected > max_chars and buf:
            flush_buf()
            if is_table_line and table_header:
                buf.extend(table_header)
        buf.append(line)
        i += 1

    flush_buf()
    if not chunks and md_text.strip():
        chunks.append({"section": "General", "page": page, "chunk_text": md_text.strip()[:max_chars]})
    return chunks


def extract_document_pages(file_path: Path) -> list[tuple[int | None, str]]:
    ext = file_path.suffix.lower()
    if ext in (".md", ".txt", ".csv", ".json"):
        return [(1, file_path.read_text(encoding="utf-8", errors="replace"))]
    if ext == ".pdf":
        try:
            import pymupdf4llm

            page_chunks = pymupdf4llm.to_markdown(str(file_path), page_chunks=True)
            out: list[tuple[int | None, str]] = []
            for idx, item in enumerate(page_chunks):
                if isinstance(item, dict):
                    pg = int(item.get("metadata", {}).get("page", idx + 1))
                    txt = str(item.get("text") or "").strip()
                    if txt:
                        out.append((pg, txt))
            if out:
                return out
        except Exception as exc:
            logger.warning("pymupdf4llm fallback for %s (%s)", file_path.name, exc)
        return [(1, f"PDF document {file_path.name} uploaded (text extraction unavailable).")]
    return [(1, f"Attachment file {file_path.name} ({ext}).")]


def ingest_document_sync(db: Session, doc: Document) -> int:
    """Extract, chunk, embed, and store DocChunk rows for a single Document."""
    doc.status = "processing"
    doc.error_message = None
    db.flush()

    file_path = Path(doc.file_path)
    if not file_path.exists():
        alt_path = get_settings().storage_path / doc.file_path
        if alt_path.exists():
            file_path = alt_path
    if not file_path.exists():
        doc.status = "failed"
        doc.error_message = f"File not found on disk: {doc.file_name}"
        db.commit()
        return 0

    pages = extract_document_pages(file_path)
    raw_chunks: list[dict[str, Any]] = []
    for pg, content in pages:
        raw_chunks.extend(chunk_markdown_structured(content, page=pg))

    if not raw_chunks:
        raw_chunks = [{"section": doc.title, "page": 1, "chunk_text": f"Document: {doc.title} ({doc.file_name})"}]

    # Clear any prior chunks for idempotent re-indexing
    existing = db.scalars(select(DocChunk).where(DocChunk.document_id == doc.id)).all()
    for ch in existing:
        db.delete(ch)
    db.flush()

    vectors, embed_model, embed_dim = embed_texts([c["chunk_text"] for c in raw_chunks])
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"

    created_chunks: list[DocChunk] = []
    for idx, (chunk_meta, vec) in enumerate(zip(raw_chunks, vectors, strict=True)):
        ch = DocChunk(
            document_id=doc.id,
            chunk_index=idx,
            chunk_text=chunk_meta["chunk_text"],
            page=chunk_meta["page"],
            section=chunk_meta["section"],
            embedding=vec,
            embedding_model=embed_model,
            embedding_dim=embed_dim,
        )
        db.add(ch)
        created_chunks.append(ch)
    db.flush()

    if is_pg:
        for ch in created_chunks:
            db.execute(
                text("UPDATE doc_chunks SET search_tsv = to_tsvector('english', :txt) WHERE id = :cid"),
                {"txt": ch.chunk_text, "cid": ch.id},
            )

    doc.status = "ready"
    doc.error_message = None
    db.commit()
    return len(created_chunks)


def ingest_document(doc_id: int) -> None:
    """BackgroundTask wrapper that ingests a Document into doc_chunks."""
    db = SessionLocal()
    try:
        doc = db.scalar(select(Document).where(Document.id == doc_id))
        if doc is None:
            return
        ingest_document_sync(db, doc)
    except Exception as exc:
        db.rollback()
        doc = db.scalar(select(Document).where(Document.id == doc_id))
        if doc is not None:
            doc.status = "failed"
            doc.error_message = str(exc)[:500]
            db.commit()
    finally:
        db.close()


def _doc_scope_label(doc: Document) -> str:
    if doc.plant_id is not None:
        return "plant"
    if doc.asset_id is not None:
        return "asset"
    if doc.type_part_id is not None:
        return "part"
    return "asset_type"


def retrieve_chunks(
    db: Session,
    *,
    org_id: int,
    query: str,
    asset_id: int | None = None,
    type_part_id: int | None = None,
    asset_type_id: int | None = None,
    plant_id: int | None = None,
    top_k: int = 5,
) -> list[dict[str, Any]]:
    """Hybrid 4-scope RAG retrieval merging cosine similarity + FTS via RRF."""
    eff_asset_type_id = asset_type_id
    eff_plant_id = plant_id
    if asset_id is not None:
        asset = db.scalar(select(Asset).where(Asset.id == asset_id, Asset.org_id == org_id))
        if asset is not None:
            eff_asset_type_id = eff_asset_type_id or asset.asset_type_id
            eff_plant_id = eff_plant_id or asset.plant_id

    stmt = (
        select(DocChunk, Document)
        .join(Document, DocChunk.document_id == Document.id)
        .where(
            Document.org_id == org_id,
            Document.status == "ready",
            Document.approval_status == "approved",
        )
    )

    scope_clauses = []
    if asset_id is not None:
        scope_clauses.append(Document.asset_id == asset_id)
    if eff_asset_type_id is not None and type_part_id is not None:
        scope_clauses.append(
            (Document.asset_type_id == eff_asset_type_id) & (Document.type_part_id == type_part_id)
        )
        scope_clauses.append(
            (Document.asset_type_id == eff_asset_type_id) & Document.type_part_id.is_(None)
        )
    elif eff_asset_type_id is not None:
        scope_clauses.append(Document.asset_type_id == eff_asset_type_id)
    if eff_plant_id is not None:
        scope_clauses.append(Document.plant_id == eff_plant_id)

    if scope_clauses:
        combined = scope_clauses[0]
        for clause in scope_clauses[1:]:
            combined = combined | clause
        stmt = stmt.where(combined)

    rows = db.execute(stmt).all()
    if not rows:
        return []

    query_vecs, q_model, _ = embed_texts([query])
    q_vec = np.asarray(query_vecs[0], dtype=np.float32)
    q_norm = float(np.linalg.norm(q_vec)) or 1.0

    q_tokens = [t for t in _tokenize(query) if t not in _STOP_WORDS]
    q_token_set = set(q_tokens)

    # PostgreSQL native tsvector rank if on PostgreSQL
    pg_fts_scores: dict[int, float] = {}
    is_pg = db.bind is not None and db.bind.dialect.name == "postgresql"
    if is_pg and not is_pgvector_active():
        pass  # keep FTS active in postgres_numpy mode!
    if is_pg and query.strip():
        chunk_ids = [ch.id for ch, _ in rows]
        try:
            fts_rows = db.execute(
                text(
                    "SELECT id, ts_rank(search_tsv, plainto_tsquery('english', :q)) AS rank "
                    "FROM doc_chunks WHERE id = ANY(:ids) "
                    "AND search_tsv @@ plainto_tsquery('english', :q)"
                ),
                {"q": query, "ids": chunk_ids},
            ).all()
            pg_fts_scores = {int(r[0]): float(r[1]) for r in fts_rows}
        except Exception:
            pg_fts_scores = {}

    scored: list[dict[str, Any]] = []
    for ch, doc in rows:
        cos_sim = 0.0
        if ch.embedding and len(ch.embedding) == EMBEDDING_DIM:
            if not ch.embedding_model or ch.embedding_model == q_model:
                c_vec = np.asarray(ch.embedding, dtype=np.float32)
                c_norm = float(np.linalg.norm(c_vec)) or 1.0
                cos_sim = float(np.dot(q_vec, c_vec) / (q_norm * c_norm))
            else:
                # Re-embed query with deterministic hash so mixed chunks remain comparable
                d_q = np.asarray(_deterministic_embed(query), dtype=np.float32)
                c_vec = np.asarray(ch.embedding, dtype=np.float32)
                c_norm = float(np.linalg.norm(c_vec)) or 1.0
                cos_sim = float(np.dot(d_q, c_vec) / ((float(np.linalg.norm(d_q)) or 1.0) * c_norm))

        chunk_tokens = set(_tokenize(f"{doc.title} {ch.section or ''} {ch.chunk_text}"))
        overlap = len(q_token_set & chunk_tokens) if q_token_set else 0
        keyword_score = pg_fts_scores.get(ch.id, 0.0) + (overlap / max(1, len(q_token_set)))
        # Exact part-number / fault-code substring bonus (alphanumeric codes with digits or separators)
        for tok in q_tokens:
            if (len(tok) >= 3 and any(ch_d.isdigit() for ch_d in tok)) and tok in ch.chunk_text.lower():
                keyword_score += 0.35

        # Gentle tie-breaker favoring machine/part-specific docs over broader scopes
        scope = _doc_scope_label(doc)
        scope_boost = 0.002 if scope in ("part", "asset") else 0.0

        scored.append(
            {
                "chunk_id": ch.id,
                "document_id": doc.id,
                "document_title": doc.title,
                "scope": scope,
                "revision": doc.revision,
                "provenance": doc.provenance,
                "page": ch.page,
                "section": ch.section,
                "chunk_text": ch.chunk_text,
                "cosine": cos_sim,
                "keyword": keyword_score,
                "overlap_count": overlap,
                "scope_boost": scope_boost,
            }
        )

    vec_sorted = sorted(scored, key=lambda x: x["cosine"], reverse=True)
    fts_sorted = sorted(
        [x for x in scored if x["keyword"] > 0],
        key=lambda x: x["keyword"],
        reverse=True,
    )
    vec_rank = {item["chunk_id"]: idx + 1 for idx, item in enumerate(vec_sorted)}
    fts_rank = {item["chunk_id"]: idx + 1 for idx, item in enumerate(fts_sorted)}

    for item in scored:
        cid = item["chunk_id"]
        rrf = 1.0 / (60.0 + vec_rank[cid])
        if cid in fts_rank:
            rrf += 1.0 / (60.0 + fts_rank[cid])
        item["score"] = round(rrf + item["scope_boost"], 6)

    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]


def answer_question(
    db: Session,
    *,
    org_id: int,
    question: str,
    asset_id: int | None = None,
    type_part_id: int | None = None,
    asset_type_id: int | None = None,
    plant_id: int | None = None,
    role: str = "technician",
) -> dict[str, Any]:
    chunks = retrieve_chunks(
        db,
        org_id=org_id,
        query=question,
        asset_id=asset_id,
        type_part_id=type_part_id,
        asset_type_id=asset_type_id,
        plant_id=plant_id,
        top_k=5,
    )

    has_lexical_evidence = any(c["overlap_count"] >= 1 or c["keyword"] >= 0.35 for c in chunks)
    has_strong_semantic = any(c["cosine"] >= 0.72 for c in chunks)
    if not chunks or (not has_lexical_evidence and not has_strong_semantic):
        return {
            "answer": (
                "I cannot answer this from the approved PlantGuard knowledge base because no "
                "relevant manual, SOP, or repair record chunks matched your query."
            ),
            "abstained": True,
            "citations": [],
            "provider": "rag-guard",
            "model": "abstention-gate",
            "badge": "Evidence Required",
            "used_fallback": False,
        }

    # Build grounded mock fallback quoting exact retrieved passages
    top_chunks = chunks[:3]
    mock_lines = []
    for c in top_chunks:
        snippet = " ".join(c["chunk_text"].split())[:420]
        mock_lines.append(f"- {snippet} [Doc #{c['document_id']}: {c['document_title']}, p.{c['page'] or 1}]")
    mock_answer = (
        f"Based on {len(top_chunks)} retrieved PlantGuard knowledge base passage(s):\n"
        + "\n".join(mock_lines)
    )

    context_blocks = "\n\n".join(
        f"[Doc #{c['document_id']} | {c['document_title']} | scope={c['scope']} | p.{c['page'] or 1} | section={c['section']}]\n"
        f"{c['chunk_text']}"
        for c in top_chunks
    )
    sys_prompt = (
        f"You are PlantGuard AI assistant helping a {role}. Answer ONLY using the provided CONTEXT. "
        "Cite exact document numbers inline like [Doc #ID p.N]. "
        "If the context does not contain the answer, reply with 'INSUFFICIENT_EVIDENCE'."
    )
    llm_resp: LLMResponse = ai_router.complete(
        [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": f"QUESTION: {question}\n\nCONTEXT:\n{context_blocks}"},
        ],
        mock_fallback_text=mock_answer,
    )

    if "INSUFFICIENT_EVIDENCE" in llm_resp.text:
        return {
            "answer": (
                "Insufficient evidence in the retrieved technical manuals and repair history to answer reliably."
            ),
            "abstained": True,
            "citations": [],
            "provider": llm_resp.provider,
            "model": llm_resp.model,
            "badge": llm_resp.badge,
            "used_fallback": llm_resp.used_fallback,
        }

    citations = [
        {
            "chunk_id": c["chunk_id"],
            "document_id": c["document_id"],
            "document_title": c["document_title"],
            "scope": c["scope"],
            "revision": c["revision"],
            "provenance": c["provenance"],
            "page": c["page"],
            "section": c["section"],
            "excerpt": c["chunk_text"][:220],
            "score": c["score"],
        }
        for c in top_chunks
    ]
    return {
        "answer": llm_resp.text,
        "abstained": False,
        "citations": citations,
        "provider": llm_resp.provider,
        "model": llm_resp.model,
        "badge": llm_resp.badge,
        "used_fallback": llm_resp.used_fallback,
    }


def verify_repair_evidence(db: Session, wo: WorkOrder) -> str:
    """Verify technician repair notes + uploaded photo evidence using vision-capable AI failover."""
    ev_dir = Path(get_settings().STORAGE_DIR) / "evidence"
    image_paths: list[Path] = []
    for url in wo.evidence_urls or []:
        fname = url.rsplit("/", 1)[-1]
        p = ev_dir / fname
        if p.exists() and p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"):
            image_paths.append(p)

    notes = (wo.repair_notes or "").strip()
    mock_summary = (
        f"SOP Check ({len(image_paths)} image(s), {len(notes)} char notes): "
        + (
            "Photo evidence attached and repair actions documented cleanly for Approver QA."
            if image_paths and len(notes) >= 10
            else "Notes recorded; verify visual photo evidence before final closure."
        )
    )
    resp = ai_router.complete(
        [
            {
                "role": "system",
                "content": "You are a maintenance QA inspector. Concisely evaluate repair notes and attached photo evidence against standard industrial lockout-tagout and repair verification SOPs in 2 sentences.",
            },
            {
                "role": "user",
                "content": f"Work Order #{wo.id}: {wo.title}\nRepair notes: {notes or 'None'}",
            },
        ],
        require_vision=len(image_paths) > 0,
        image_paths=image_paths or None,
        mock_fallback_text=mock_summary,
    )
    return f"[{resp.badge}] {resp.text}"


def index_closed_work_order(db: Session, wo: WorkOrder) -> Document:
    """Auto-embed a closed work order at machine-instance scope into the RAG KB."""
    asset = db.scalar(select(Asset).where(Asset.id == wo.asset_id))
    part = db.scalar(select(TypePart).where(TypePart.id == wo.type_part_id)) if wo.type_part_id else None
    asset_tag = asset.tag if asset else f"ASSET-{wo.asset_id}"
    part_label = part.label if part else "Whole machine"

    md_content = (
        f"# Closed Maintenance Record — WO #{wo.id}\n\n"
        f"- **Asset:** {asset.name if asset else ''} ({asset_tag})\n"
        f"- **Sub-component:** {part_label}\n"
        f"- **Tier:** {wo.tier}\n"
        f"- **Title:** {wo.title}\n\n"
        f"## Failure Context\n{wo.description or 'Triggered by threshold monitor.'}\n\n"
        f"## Technician Repair Actions\n{wo.repair_notes or 'Resolved cleanly.'}\n\n"
        f"## QA Compliance Summary\n{wo.ai_compliance_summary or 'Approved and closed.'}\n"
    )

    out_dir = Path(get_settings().STORAGE_DIR) / "wo_kb"
    out_dir.mkdir(parents=True, exist_ok=True)
    fname = f"wo_{wo.id}_{asset_tag}.md"
    fpath = out_dir / fname
    fpath.write_text(md_content, encoding="utf-8")

    existing_doc = db.scalar(
        select(Document).where(
            Document.org_id == wo.org_id,
            Document.asset_id == wo.asset_id,
            Document.file_name == fname,
        )
    )
    if existing_doc is None:
        existing_doc = Document(
            org_id=wo.org_id,
            asset_id=wo.asset_id,
            title=f"Repair Record WO #{wo.id} · {part_label}",
            kind="other",
            file_name=fname,
            file_path=str(fpath),
            size_bytes=len(md_content.encode("utf-8")),
            status="pending",
            revision="1.0",
            approval_status="approved",
            provenance="synthetic",
        )
        db.add(existing_doc)
        db.flush()
    else:
        existing_doc.size_bytes = len(md_content.encode("utf-8"))
        existing_doc.file_path = str(fpath)

    ingest_document_sync(db, existing_doc)
    return existing_doc
