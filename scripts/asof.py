"""Rewind the event history physically, then re-run selection without any future outcomes."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))

from engine.bundle import FIELDS, canonical, encode_week, ranking_reference, sha
from engine.compare import compare, split_before
from engine.diagnosis import anonymous_sellers
from engine.evaluation import CHOSEN
from engine.policy import fit
from engine.shifts import FIT_END, TEST_START, prepare
from engine.source import Order, SOURCE_SHA256, read_dataset, require


def rewind(orders, cutoff):
    """Remove not-yet-purchased orders and all final status information.

    The version of the promise, dispatch limit, seller, item and states is taken as given.
    These source attributes lack a time-stamped change history.
    """
    count = Counter()
    masked = []
    for o in orders:
        if o.purchase > cutoff:
            count["futurePurchases"] += 1
            continue
        counted = []
        for col, stamp in (("approvals",o.approval),("handoffs",o.carrier),("receipts",o.receipt)):
            if stamp is not None and stamp > cutoff:
                count[col] += 1
                stamp = None
            counted.append(stamp)
        reviews = tuple(r for r in o.reviews if r.answer<=cutoff and r.created<=cutoff)
        count["answers"] += len(o.reviews)-len(reviews)
        masked.append(Order(o.key, o.purchase, *counted, o.end, "", o.seller, o.origin, o.dest,
                            o.category, o.limit, o.amount, o.items, reviews))
    count["removedStatuses"] = len(masked)
    return masked, dict(count)


def audit(source):
    origin = read_dataset(source)
    codes = anonymous_sellers(origin)
    blob = (ROOT / "src/snapshot.json").read_bytes()
    snapshot = json.loads(blob)
    require(snapshot["fields"] == list(FIELDS) and FIELDS[-3:]==("eventHour","receiptHour","answered"),
            "快照字段已变更")
    saved = json.loads((ROOT/"evidence/ranking-sha256.json").read_bytes())
    dev = json.loads((ROOT/"evidence/development.json").read_bytes())
    results = []
    model = None
    for idx, (expected, ref) in enumerate(zip(snapshot["weeks"], saved, strict=True)):
        t = datetime.fromisoformat(expected["date"]+"T08:00:00")
        visible, removed = rewind(origin.orders,t)
        # Build the complete timeline afresh for each Monday. No cached feature state crosses cuts.
        shifts = prepare(visible, until=t)
        if idx == 0:
            require(t==TEST_START, "第一周早班不匹配")
            require(canonical(compare(shifts))==canonical(dev),"擦除未来记录后开发期选型结果变化")
            model = fit(split_before(shifts, FIT_END, t), CHOSEN)
            for key in ("name","weights","intercept","means","scales","steps"):
                require(canonical(getattr(model,key))==canonical(snapshot["model"][key]),
                        "擦除未来记录后最终拟合发生变化 "+key)
        week = shifts[-1]
        actual = encode_week(week,codes,snapshot["states"])
        require(week.t==t and actual["date"]==ref["date"]==expected["date"],"班次错位")
        require(len(actual["rows"])==len(expected["rows"]), "候选数发生变化")
        for k,(a,b) in enumerate(zip(actual["rows"],expected["rows"],strict=True),1):
            require(a[-3:]==[-1,-1,0], "截断后仍有未来结果")
            require(a[:-3]==b[:-3], f"{t.date()} 第{k}笔可见字段不一致")
        require(ranking_reference([week],model)==[ref], f"{t.date()} 盲排顺序不一致")
        results.append(dict(date=actual["date"],masked=removed,candidates=len(week.features),
                            allFutureLabelsAbsent=True,matchedRankings=len(ref)-1))
        print(f"{idx+1:2d} / 24  {t.date()}  {len(week.features)} candidates verified",flush=True)
        del visible, shifts, week, actual
    n=sum(x["candidates"] for x in results)
    require(len(results)==24 and n==6781, "验证范围不足")
    return dict(sourceSHA256=SOURCE_SHA256,snapshotSHA256=sha(blob),asOfHour="08:00",
                developmentReproducedAtTestStart=True,frozenFitReproducedAtTestStart=True,
                visibleFields=list(FIELDS[:-3]),rowsCompared=n,fieldValuesCompared=n*(len(FIELDS)-3),
                rankingsCompared=sum(r["matchedRankings"] for r in results),
                caveat="Assumes promise, shipping limit, seller, order contents and state fields were unchanged. Event timestamps are not ingestion timestamps.",
                weeks=results)


def main():
    cli=argparse.ArgumentParser(description="逐周移除未来事件，重算历史、候选、拟合与四种名单")
    cli.add_argument("--source",type=Path,required=True)
    cli.add_argument("--record",action="store_true",help="写入同版脱敏核对记录")
    args=cli.parse_args()
    result=audit(args.source)
    data=canonical(result,True)
    target=ROOT/"evidence/asof-audit.json"
    if args.record:
        target.write_bytes(data)
    else:
        require(target.read_bytes()==data,"重新核对与随包记录不一致")
    print(result["fieldValuesCompared"],"feature values",result["rankingsCompared"],"rankings",sha(data))


if __name__=="__main__":
    main()
