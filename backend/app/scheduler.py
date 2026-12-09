import logging
from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import select

from app.database import SessionLocal
from app.models import Asset
from app.telemetry_engine import run_escalation_tick, step_asset_telemetry

logger = logging.getLogger("plantguard.scheduler")

_scheduler: BackgroundScheduler | None = None


def _escalation_job() -> None:
    db = SessionLocal()
    try:
        approved = run_escalation_tick(db)
        if approved:
            logger.info("Scheduler auto-approved %d Tier 2 work order(s).", len(approved))
    except Exception as exc:
        logger.warning("Escalation job error: %s", exc)
    finally:
        db.close()


def _telemetry_replay_job() -> None:
    db = SessionLocal()
    try:
        assets = db.scalars(select(Asset).where(Asset.status == "active")).all()
        for asset in assets:
            step_asset_telemetry(db, asset)
    except Exception as exc:
        logger.warning("Telemetry replay job error: %s", exc)
    finally:
        db.close()


def start_scheduler() -> None:
    global _scheduler
    if _scheduler is not None and _scheduler.running:
        return

    # Catch up any deadlines missed while server was offline
    _escalation_job()

    sched = BackgroundScheduler(daemon=True)
    sched.add_job(_escalation_job, "interval", seconds=15, id="escalation_tick", replace_existing=True)
    sched.add_job(_telemetry_replay_job, "interval", seconds=12, id="telemetry_replay", replace_existing=True)
    sched.start()
    _scheduler = sched
    logger.info("APScheduler started (escalation_tick=15s, telemetry_replay=12s)")


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
