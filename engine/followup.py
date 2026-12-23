"""Post-evaluation diagnostics. Nothing here is imported by feature engineering or ranking."""
from __future__ import annotations

from collections import Counter, defaultdict
from statistics import median

from .evaluation import METHODS, resample_blocks
from .policy import probability, ranked
from .shifts import (HORIZON, PRIMARY_K, TEST_START, TEST_END, outcome, screen, shift_at)
from .source import HOUR, require


def track(o, result) -> str:
    """Do not move the fixed evaluation cutoff. Trace receipts separately."""
    if result.signed_after is not None:
        return "inside"
    if o.receipt is not None and o.receipt >= o.end + HORIZON:
        return "later"
    return "absent"


def extra_diagnostics(orders, weeks, model):
    lookup = {o.key: o for o in orders}
    source = defaultdict(Counter)
    for o in orders:
        t = shift_at(o.end)
        if TEST_START <= t <= TEST_END:
            cause = screen(o, t)[0]
            source[cause]["n"] += 1
            source[cause]["events"] += int(outcome(o, t).event)
    require(source["eligible"]["n"] == sum(len(w.features) for w in weeks), "入围口径未对齐")
    require(source["eligible"]["events"] == sum(r.event for w in weeks for r in w.results.values()), "事件未对齐")
    trails, spans = [], []
    by_month = defaultdict(Counter)
    receipt = defaultdict(Counter)
    diffs = defaultdict(list)
    benchmarks = ("pool", *METHODS)
    for w in weeks:
        month = by_month[w.t.strftime("%Y-%m")]
        month["weeks"] += 1
        later = []
        status = {}
        for i, k in enumerate(sorted(w.results), 1):
            o, result = lookup[k], w.results[k]
            where = track(o, result)
            if where == "later":
                later.append(i)
            status[k] = where
            if result.event:
                spans.append(result.answer_after - (o.end - w.t) // HOUR)
        trails.append(later)
        weekly = {}
        for name in benchmarks:
            cohort = w.features if name == "pool" else ranked(w, name, model)[:PRIMARY_K]
            units, successes = Counter(), Counter()
            for i, f in enumerate(cohort):
                key = f.view.key
                group = status[key]
                units[group] += 1
                y = w.results[key].event
                if y:
                    successes[group] += 1
                if name == "pool":
                    month["modelProbabilitySum"] += probability(model.score(f))
                    month["orders"] += 1
                # Hypothetical one-person, sequential screening at 5 minutes per record.
                # Uses the known promise deadline, never time of a later survey.
                elif f.view.due * 60 - (i + 1) * 5 >= 48 * 60:
                    receipt[name]["hours48Left"] += 1
                    receipt[name]["hitsHours48Left"] += int(y)
            for group in ("inside", "later", "absent"):
                receipt[name][group + "Count"] += units[group]
                receipt[name][group + "Hits"] += successes[group]
            month[name] += sum(successes.values())
            weekly[name] = successes
        for name, groups in {"fixedEvent": ("inside", "later", "absent"),
                             "inWindowReceipt": ("inside",),
                             "receiptAnywhere": ("inside", "later")}.items():
            diffs[name].append(sum(weekly["age"][g] - weekly["due"][g] for g in groups))
    for row in by_month.values():
        row["meanModelProbability"] = round(row.pop("modelProbabilitySum") / row["orders"], 6)
        row["observedRate"] = round(row["pool"] / row["orders"], 6)
    spread = {}
    for name, delta in diffs.items():
        spread[name] = {"gap": sum(delta), "weekly": delta, "block4": resample_blocks(delta),
                        "block1": resample_blocks(delta, length=1),
                        "omitOneWeek": [sum(delta) - max(delta), sum(delta) - min(delta)],
                        "first12": sum(delta[:12]), "last12": sum(delta[12:])}
    return trails, {"scope": dict(source), "followUp": dict(receipt), "ageMinusDue": spread,
                    "byMonth": dict(by_month),
                    "hoursFromPromiseEndToFirstEvent": {"minimum": min(spans), "median": median(spans),
                                                        "maximum": max(spans),
                                                        "beforePromiseEnd": sum(v < 0 for v in spans)}}
