"""Development only. The source call never builds evaluation cohorts."""
import argparse
import json
from dataclasses import asdict
from datetime import datetime

from .policy import MODELS, RIDGE, RULES, fit, ranked, probability
from .shifts import FIRST_FIT_END, DEV_START, FIT_END, PRIMARY_K, prepare
from .source import read_dataset, require, DAY


def split_before(weeks, end: datetime, next_start: datetime):
    require(end + 22 * DAY < next_start, "拟合观察期与后续样本重叠")
    return [w for w in weeks if w.ready and w.t <= end]


def compare(weeks):
    train = split_before(weeks, FIRST_FIT_END, DEV_START)
    dev = [w for w in weeks if DEV_START <= w.t <= FIT_END]
    require(len(dev) == 10 and all(w.ready for w in dev), "开发比较周不足")
    report = {"fitN": sum(len(w.features) for w in train), "k": PRIMARY_K, "ridge": RIDGE,
              "devShifts": [str(w.t.date()) for w in dev],
              "candidates": [len(w.features) for w in dev],
              "events": [sum(r.event for r in w.results.values()) for w in dev],
              "rankers": {}}
    for method in (*RULES, *MODELS):
        model = fit(train, method) if method in MODELS else None
        results = {"shiftHits": [], "totals": {str(k): 0 for k in (6, 12, 24, 36, 48, 72, 96)}}
        brier = 0
        for w in dev:
            ordered = ranked(w, method, model)
            ys = [int(w.results[f.view.key].event) for f in ordered]
            for k in results["totals"]:
                results["totals"][k] += sum(ys[:int(k)])
            results["shiftHits"].append(sum(ys[:PRIMARY_K]))
            if model:
                brier += sum((probability(model.score(f)) - y)**2 for f, y in zip(ordered, ys))
        if model:
            results["brier"] = round(brier / sum(report["candidates"]), 6)
            results["fit"] = asdict(model)
        report["rankers"][method] = results
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description="只使用拟合和开发期比较排序策略")
    cli.add_argument("--source", required=True)
    data = read_dataset(cli.parse_args().source)
    print(json.dumps(compare(prepare(data.orders, FIT_END)), indent=2))
