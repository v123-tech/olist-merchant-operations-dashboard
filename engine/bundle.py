"""Export aggregate diagnostics and anonymized, time-bucketed case features only."""
from __future__ import annotations

import hashlib
import json
from collections import Counter
from pathlib import Path

from .compare import compare
from .diagnosis import CATEGORIES, anonymous_sellers, diagnosis
from .evaluation import CHOSEN, METHODS, evaluate
from .followup import extra_diagnostics
from .policy import ranked
from .shifts import Shift, prepare
from .source import SOURCE_SHA256, SOURCE_BYTES, read_dataset, require

VERSION = 3
# The order of the compact fields is part of the browser data contract.
FIELDS = ("seller", "category", "origin", "dest", "due", "age", "prep", "delay",
          "scope", "peers", "p75", "longShare", "sellerN", "sellerOver",
          "pressure", "pressureN", "missed", "eventHour", "receiptHour", "answered")


def canonical(data, pretty=False) -> bytes:
    fmt = {"indent": 2} if pretty else {"separators": (",", ":")}
    return (json.dumps(data, ensure_ascii=False, allow_nan=False, **fmt) + "\n").encode()


def sha(raw: bytes):
    return hashlib.sha256(raw).hexdigest()


def encode_week(w: Shift, codes, states):
    rows = []
    for f in sorted(w.features, key=lambda obj: obj.view.key):
        v = f.view
        r = w.results[v.key]
        # Raw keys, review text, precise points in time and amounts never enter this case file.
        rows.append([codes[v.seller], CATEGORIES.index(v.category), states.index(v.origin),
                     states.index(v.dest), v.due, v.age, v.prep, v.delay, f.scope, f.peers,
                     f.p75, f.long_share, f.seller_n, f.seller_over, f.pressure,
                     f.pressure_n, f.missed,
                     r.answer_after if r.event else -1,
                     r.signed_after if r.signed_after is not None else -1, int(r.any_review)])
    require(all(len(row) == len(FIELDS) and all(type(n) is int for n in row) for row in rows),
            "周数据类型异常")
    return {"date": w.t.date().isoformat(), "rows": rows}


def ranking_reference(weeks, model):
    """All four rankings, every candidate. Hash the public sequential IDs, not source keys."""
    reference = []
    for w in weeks:
        order_codes = {k: i + 1 for i, k in enumerate(sorted(w.results))}
        week = {"date": w.t.date().isoformat()}
        for m in METHODS:
            indexes = [str(order_codes[f.view.key]) for f in ranked(w, m, model)]
            week[m] = sha(",".join(indexes).encode("ascii"))
        reference.append(week)
    return reference


def generate(path: Path):
    data = read_dataset(path)
    codes = anonymous_sellers(data)
    shifts = prepare(data.orders)
    report, model, evaluation = evaluate(shifts)
    states = sorted({o.dest for o in data.orders} | set(data.sellers.values()))
    summary = diagnosis(data, codes)
    weeks = [encode_week(w, codes, states) for w in evaluation]
    later, followup = extra_diagnostics(data.orders, evaluation, model)
    for week, extra in zip(weeks, later, strict=True):
        week["later"] = extra  # only anonymized ordinals, separate from rank inputs
    audit = {
        "input": {"bytes": SOURCE_BYTES, "sha256": SOURCE_SHA256},
        "counts": data.counts,
        "validDelivery": sum(o.valid_delivery for o in data.orders),
        "late": sum(o.late for o in data.orders),
        "orderedStages": summary["stages"],
        "sellerAuditN": len(summary["sellers"]),
        "merchantOrders": sum(x[2] for x in summary["sellers"]),
        "referenceLevels": summary["refLevels"],
        "evaluationWeeks": len(weeks),
        "distinctCases": sum(len(w.results) for w in evaluation),
        "distinctSellers": len({f.view.seller for w in evaluation for f in w.features}),
        "scopeCounts": dict(Counter(str(f.scope) for w in evaluation for f in w.features)),
    }
    development = compare(shifts)
    payload = {"version": VERSION, "source": "Olist v2", "model": report["model"], "fields": FIELDS,
               "categories": CATEGORIES, "states": states, "weeks": weeks, "history": summary,
               "flow": report["flow"], "scopeEvents": {k: v["events"] for k, v in followup["scope"].items()},
               "audit": {"caseMerchants": audit["distinctSellers"],
               "modelDev": {m: r["totals"]["24"] for m, r in development["rankers"].items()}}}
    raw = canonical(payload)
    # Forbid original identifiers from any source table in the runtime file.
    require(not any(x.encode() in raw for x in data.sellers), "发现原始商家标识")
    audit["snapshot"] = {"bytes": len(raw), "sha256": sha(raw)}
    return {"src/snapshot.json": raw,
            "evidence/development.json": canonical(development, True),
            "evidence/audit.json": canonical(audit, True),
            "evidence/out-of-time.json": canonical(report, True),
            "evidence/sensitivity.json": canonical(followup, True),
            "evidence/ranking-sha256.json": canonical(ranking_reference(evaluation, model), True)}
