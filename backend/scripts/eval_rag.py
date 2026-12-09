"""Golden-question RAG evaluation script across 4 inheritance scopes + abstention."""
from pathlib import Path
import sys
from sqlalchemy import select

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.database import SessionLocal  # noqa: E402
from app.models import Asset, Organization, TypePart  # noqa: E402
from app.rag_service import answer_question  # noqa: E402
from app.seed import seed_demo_data  # noqa: E402


GOLDEN_CASES = [
    {
        "id": "Q1_plant_loto",
        "question": "What LOTO isolation voltage check is required before servicing Main plant pumps?",
        "asset_tag": "PUMP-1",
        "part_component": None,
        "expect_abstain": False,
        "expected_terms": ["415v", "loto-pl1", "2 v"],
        "expected_doc_substr": "Lockout-Tagout",
    },
    {
        "id": "Q2_part_bearing_code",
        "question": "What bearing part code and fault code E-401 apply to CHLF electricMotor?",
        "asset_tag": "PUMP-1",
        "part_component": "electricMotor",
        "expect_abstain": False,
        "expected_terms": ["skf-6205-2z", "e-401"],
        "expected_doc_substr": "Electric Motor",
    },
    {
        "id": "Q3_asset_type_nis_torque",
        "question": "What bolt torque and radial runout tolerance apply to NIS coupling fault V-204?",
        "asset_tag": "NIS-01",
        "part_component": None,
        "expect_abstain": False,
        "expected_terms": ["48 nm", "0.05 mm", "v-204"],
        "expected_doc_substr": "Coupling & Vibration Guide",
    },
    {
        "id": "Q4_machine_seal_kit",
        "question": "Which mechanical seal kit and flow rate were recorded for PUMP-1?",
        "asset_tag": "PUMP-1",
        "part_component": None,
        "expect_abstain": False,
        "expected_terms": ["grundfos-cr12-sic", "185 l/min"],
        "expected_doc_substr": "Commissioning",
    },
    {
        "id": "Q5_abstain_off_topic",
        "question": "What is the melting point of titanium isotopes on Jupiter?",
        "asset_tag": "PUMP-1",
        "part_component": None,
        "expect_abstain": True,
        "expected_terms": [],
        "expected_doc_substr": None,
    },
    {
        "id": "Q6_abstain_cross_machine",
        "question": "What is the cryo-helium boiling curve in reactor core 9?",
        "asset_tag": "NIS-01",
        "part_component": None,
        "expect_abstain": True,
        "expected_terms": [],
        "expected_doc_substr": None,
    },
]


def run_eval() -> int:
    db = SessionLocal()
    try:
        seed_demo_data(db)
        org = db.scalar(select(Organization).order_by(Organization.id.asc()))
        assert org is not None

        passed = 0
        print(f"Running Golden-Question RAG Eval ({len(GOLDEN_CASES)} cases)...")
        print("-" * 78)
        for case in GOLDEN_CASES:
            asset = db.scalar(
                select(Asset).where(Asset.org_id == org.id, Asset.tag == case["asset_tag"])
            )
            part = None
            if asset and case["part_component"]:
                part = db.scalar(
                    select(TypePart).where(
                        TypePart.asset_type_id == asset.asset_type_id,
                        TypePart.component_id == case["part_component"],
                    )
                )

            res = answer_question(
                db,
                org_id=org.id,
                question=case["question"],
                asset_id=asset.id if asset else None,
                type_part_id=part.id if part else None,
            )

            ok = True
            reason = "OK"
            if case["expect_abstain"]:
                if not res["abstained"] or len(res["citations"]) > 0:
                    ok = False
                    reason = f"Expected abstain=True with 0 citations, got abstain={res['abstained']}"
            else:
                ans_low = res["answer"].lower()
                missing = [t for t in case["expected_terms"] if t not in ans_low]
                titles = " | ".join(c["document_title"] for c in res["citations"])
                if res["abstained"]:
                    ok = False
                    reason = "Unexpectedly abstained"
                elif case["expected_doc_substr"] and case["expected_doc_substr"] not in titles:
                    ok = False
                    reason = f"Missing expected doc '{case['expected_doc_substr']}' in {titles}"
                elif missing:
                    ok = False
                    reason = f"Missing expected terms in answer: {missing}"

            if ok:
                passed += 1
            print(
                f"[{'PASS' if ok else 'FAIL'}] {case['id']}: "
                f"provider={res['provider']} citations={len(res['citations'])} -> {reason}"
            )

        print("-" * 78)
        print(f"RAG Evaluation Summary: {passed}/{len(GOLDEN_CASES)} passed ({passed * 100 // len(GOLDEN_CASES)}%)")
        return 0 if passed == len(GOLDEN_CASES) else 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(run_eval())
