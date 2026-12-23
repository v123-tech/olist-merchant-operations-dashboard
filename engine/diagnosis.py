"""Retrospective only. Never pass these tables to the weekly ranker."""
from __future__ import annotations

from collections import Counter, defaultdict
from hashlib import sha256

from .categories import GROUPS
from .source import DAY, Dataset, Order, latest, require

CATEGORIES = [*GROUPS, "未分类"]
MIN_SELLER = 30
MIN_OTHERS = 30
BANDS = ("按期", "晚 1–2 天", "晚 3–5 天", "晚 6–10 天", "晚 11–20 天", "晚 21 天以上")


def anonymous_sellers(data: Dataset) -> dict[str, int]:
    """Stable codes depend only on the supplied seller dimension, never on performance."""
    order = sorted(data.sellers, key=lambda key: sha256(("Miaodian/v3/" + key).encode("ascii")).digest())
    return {sid: index for index, sid in enumerate(order, 1)}


def band(days: int):
    return sum(days > boundary for boundary in (0, 2, 5, 10, 20))


def stage(o: Order) -> str:
    if o.seller is None:
        return "multiple"
    if (o.approval is None or o.approval < o.purchase or o.limit is None or
            not o.approval <= o.limit < o.end or o.carrier is None or
            o.receipt is None or not o.approval <= o.carrier <= o.receipt):
        return "invalid"
    return "on" if o.carrier <= o.limit else "over"


def strata(o: Order) -> tuple:
    day = o.end - DAY
    quarter = (day.year, (day.month - 1) // 3 + 1)
    return ((quarter, o.origin, o.dest), (quarter, o.dest), (quarter,), ())


class Peers:
    """Indirect standardization, excluding the focal seller from every reference cell."""
    def __init__(self, comparable: list[Order]):
        self.all = defaultdict(Counter)
        self.own = defaultdict(Counter)
        for o in comparable:
            for cell in strata(o):
                for group in (self.all[cell], self.own[o.seller, cell]):
                    group["n"] += 1
                    group["late"] += int(o.late)

    def expected(self, o: Order) -> tuple[float, int]:
        for depth, cell in enumerate(strata(o)):
            total, own = self.all[cell], self.own[o.seller, cell]
            denom = total["n"] - own["n"]
            if denom >= MIN_OTHERS:
                return (total["late"] - own["late"]) / denom, depth
        raise ValueError("对照的其他商家订单样本不足")


def diagnosis(dataset: Dataset, sellers: dict[str, int]):
    # Band layout: orders, valid reviews, low, pre-receipt reviews, pre-receipt low.
    bands = [[0] * 5 for _ in BANDS]
    stages = {name: [0] * 4 for name in ("on", "over", "invalid", "multiple")}
    comparable = []
    for o in dataset.orders:
        if not o.valid_delivery:
            continue
        idx = band(max(0, (o.receipt.date() - (o.end - DAY).date()).days))
        row = bands[idx]
        row[0] += 1
        review = latest(o.reviews)
        if review:
            row[1] += 1
            row[2] += int(review.score <= 2)
            if review.answer < o.receipt:
                row[3] += 1
                row[4] += int(review.score <= 2)
        status = stage(o)
        tally = stages[status]
        tally[0] += 1
        tally[1] += int(o.late)
        tally[2] += int(bool(o.late and review and review.score <= 2))
        tally[3] += int(bool(o.late and review and review.score <= 2 and review.answer < o.receipt))
        if status in ("on", "over"):
            comparable.append(o)

    references = Peers(comparable)
    groups = defaultdict(list)
    for o in comparable:
        groups[o.seller].append(o)
    table, depth_counts = [], Counter()
    small = 0
    for sid, orders in groups.items():
        if len(orders) < MIN_SELLER:
            small += len(orders)
            continue
        categories, depths, metrics = Counter(), Counter(), Counter()
        expected = 0.0
        for o in orders:
            categories[o.category] += o.amount
            metrics["over"] += int(o.carrier > o.limit)
            metrics["late"] += int(o.late)
            metrics["both"] += int(o.late and o.carrier > o.limit)
            metrics["value"] += o.amount
            rate, level = references.expected(o)
            expected += rate
            depths[level] += 1
        category = min(categories, key=lambda k: (-categories[k], k))
        depth_counts.update(depths)
        # See docs for the compact contract. Currency is in cents.
        table.append([sellers[sid], CATEGORIES.index(category), len(orders), metrics["value"],
                      metrics["over"], metrics["late"], metrics["both"],
                      round(expected, 4), depths[0], depths[1], depths[2], depths[3]])
    table.sort(key=lambda r: r[0])
    require(sum(r[2] for r in table) + small == len(comparable), "商家复核分母不守恒")
    require(sum(sum(r[8:]) for r in table) == len(comparable) - small, "分层参照不完整")
    require(sum(r[0] for r in bands) == sum(r[0] for r in stages.values()) == 96470, "有效妥投分母异常")
    return {"counts": dataset.counts, "start": str(min(o.purchase for o in dataset.orders).date()),
            "end": str(max(o.purchase for o in dataset.orders).date()), "bands": bands,
            "bandNames": list(BANDS), "stages": stages, "sellers": table, "minN": MIN_SELLER,
            "refN": MIN_OTHERS, "smallOrders": small, "comparable": len(comparable),
            "hasComparable": len(groups), "refLevels": [depth_counts[n] for n in range(4)]}
