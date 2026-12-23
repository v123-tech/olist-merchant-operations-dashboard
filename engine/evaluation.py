"""Evaluate the one chosen method against all three non-ML alternatives."""
from __future__ import annotations

from collections import Counter
from dataclasses import asdict
from math import ceil
from random import Random
from statistics import median

from .compare import split_before
from .policy import MODELS, RULES, RIDGE, Logit, fit, probability, ranked
from .shifts import FIT_END, TEST_START, TEST_END, PRIMARY_K, Shift
from .source import require

CHOSEN = "pressure"
METHODS = (CHOSEN, *RULES)
CAPACITIES = (6, 12, 18, 24, 30, 36, 48, 60, 72, 84, 96)


def resample_blocks(gaps: list[int], length=4, repeats=5000) -> list[int]:
    """Paired descriptive resampling of consecutive weeks. Not a causal interval."""
    rng = Random(20261214)
    n = len(gaps)
    blocks = [sum((gaps + gaps)[i:i + length]) for i in range(n)]
    require(n % length == 0, "重采样块数需整除周数")
    sims = sorted(sum(blocks[rng.randrange(n)] for _ in range(n // length))
                  for _ in range(repeats))
    return [sims[ceil(q * repeats) - 1] for q in (0.025, 0.975)]


def raw_results(week: Shift, method: str, model: Logit, k: int):
    picks = ranked(week, method, model)[:k]
    keys = [f.view.key for f in picks]
    outcomes = [week.results[key] for key in keys]
    events = {key for key in keys if week.results[key].event}
    signed = [r for r in outcomes if r.signed_after is not None]
    delivered = [r for r in outcomes if r.delivered_final]
    signals = {
        "reviewed": sum(r.any_review for r in outcomes),
        "signed": len(signed),
        "signedHits": sum(r.event for r in signed),
        "validFinal": len(delivered),
        "validFinalHits": sum(r.event for r in delivered),
        "cancelled": sum(r.cancelled for r in outcomes),
        "hits": len(events),
        "seats": len(picks),
        "lead48": sum(week.results[key].answer_after >= 48 for key in events),
        "overLimit": sum(f.view.delay > 0 for f in picks),
        "due40": sum(f.view.due == 40 for f in picks),
        "outsideState": sum(f.view.origin != f.view.dest for f in picks),
    }
    return signals, set(keys), events


def assessment(weeks: list[Shift], model: Logit):
    require(len(weeks) == 24 and all(w.ready for w in weeks), "评估期须有24个完整班次")
    weekly, lead = [], []
    totals = {m: Counter() for m in METHODS}
    swaps = {m: Counter() for m in RULES}
    flow, base = Counter(), Counter()
    errors = []
    segments = {s: Counter() for s in ("同州", "跨州", "交运按期", "交运超时", "线路回退", "线路可用")}
    for w in weeks:
        base.update(raw_results(w, CHOSEN, model, len(w.features))[0])
        flow.update(w.counts)
        chosen, selected, events = raw_results(w, CHOSEN, model, PRIMARY_K)
        lead.extend(w.results[key].answer_after for key in events)
        row = {"date": w.t.date().isoformat(), "eligible": len(w.features),
               "events": sum(r.event for r in w.results.values()),
               "verified": sum(r.signed_after is not None for r in w.results.values()),
               "seats": chosen["seats"], CHOSEN: chosen["hits"]}
        totals[CHOSEN].update(chosen)
        for method in RULES:
            stats, controls, baseline = raw_results(w, method, model, PRIMARY_K)
            totals[method].update(stats)
            swaps[method].update({"shared": len(selected & controls), "sharedHits": len(events & baseline),
                                  "extra": len(events - baseline), "missed": len(baseline - events)})
            row[method] = stats["hits"]
        weekly.append(row)
        due_keys = {f.view.key for f in ranked(w, "due")[:PRIMARY_K]}
        for f in w.features:
            key = f.view.key
            y = w.results[key].event
            errors.append((probability(model.score(f)) - y)**2)
            for g in ("同州" if f.view.origin == f.view.dest else "跨州",
                      "交运按期" if f.view.delay <= 0 else "交运超时",
                      "线路可用" if f.scope == 0 else "线路回退"):
                segments[g].update({"pool": 1, "events": int(y), "selected": int(key in selected),
                                    "hits": int(key in events), "dueSelected": int(key in due_keys),
                                    "dueHits": int(key in due_keys and y)})
    pairs = {}
    for method in RULES:
        diff = [r[CHOSEN] - r[method] for r in weekly]
        pairs[method] = dict(swaps[method], gap=sum(diff), wins=sum(v > 0 for v in diff),
                             ties=diff.count(0), losses=sum(v < 0 for v in diff),
                             pairedFourWeekRange=resample_blocks(diff),
                             pairedOneWeekRange=resample_blocks(diff, length=1))
    curve = []
    for k in CAPACITIES:
        row = {"k": k, "seats": sum(min(k, len(w.features)) for w in weeks)}
        for method in METHODS:
            row[method] = sum(raw_results(w, method, model, k)[0]["hits"] for w in weeks)
        curve.append(row)
    return {"weekly": weekly, "flow": dict(flow), "pool": dict(base), "primaryK": PRIMARY_K,
            "totals": totals, "pairs": pairs, "curve": curve, "segments": segments,
            "medianHoursToObservedEvent": median(lead), "brier": round(sum(errors) / len(errors), 6)}


def evaluate(shifts: list[Shift]):
    fit_set = split_before(shifts, FIT_END, TEST_START)
    evaluation = [w for w in shifts if TEST_START <= w.t <= TEST_END]
    model = fit(fit_set, CHOSEN)
    train_ids = {x.view.key for w in fit_set for x in w.features}
    test_ids = {x.view.key for w in evaluation for x in w.features}
    require(not train_ids & test_ids and len(test_ids) == sum(len(w.features) for w in evaluation),
            "同一订单在多个班次被计数")
    report = assessment(evaluation, model)
    report["model"] = dict(asdict(model), columns=MODELS[CHOSEN], ridge=RIDGE,
                           fitN=len(train_ids), fitEvents=sum(sum(r.event for r in w.results.values()) for w in fit_set),
                           fitShifts=len(fit_set), overlap=len(train_ids & test_ids))
    return report, model, evaluation
