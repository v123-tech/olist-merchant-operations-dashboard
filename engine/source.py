"""Read the pinned Olist archive. Identifiers and exact times stay in this process."""
from __future__ import annotations

import csv
import hashlib
import io
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from zipfile import ZipFile

from .categories import CATEGORY

SOURCE_SHA256 = "967e41e04fc306fe604e2a693f488995a8b41e5047418f8a5c8e4abd6deca784"
SOURCE_BYTES = 44_717_580
DAY = timedelta(days=1)
HOUR = timedelta(hours=1)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def parse(value: str) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def cents(value: str) -> int:
    try:
        n = Decimal(value) * 100
        if n.is_finite() and n >= 0 and n == n.to_integral_value():
            return int(n)
    except (InvalidOperation, TypeError, ValueError):
        pass
    raise ValueError("商品单价必须是非负的整数分")


def rows(archive: ZipFile, name: str):
    target = f"olist_{name}_dataset.csv"
    require(archive.namelist().count(target) == 1, "缺少唯一输入 " + target)
    with archive.open(target) as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig", newline=""))


@dataclass(frozen=True, slots=True)
class Review:
    answer: datetime
    created: datetime
    score: int
    key: str
    line: int


def valid_review(r: Review, purchase: datetime) -> bool:
    return (1 <= r.score <= 5 and r.answer >= purchase
            and r.created.date() >= purchase.date())


def latest(reviews: tuple[Review, ...]) -> Review | None:
    if not reviews:
        return None
    # Latest valid answer, then latest creation. Break remaining ties by key and row,
    # without using a local system time zone to compare source timestamps.
    answer = max(r.answer for r in reviews)
    created = max(r.created for r in reviews if r.answer == answer)
    return min((r for r in reviews if r.answer == answer and r.created == created),
               key=lambda r: (r.key, r.line))


@dataclass(frozen=True, slots=True)
class Order:
    key: str
    purchase: datetime
    approval: datetime | None
    carrier: datetime | None
    receipt: datetime | None
    end: datetime          # first instant AFTER the promised calendar day
    status: str            # descriptive audit only
    seller: str | None
    origin: str | None
    dest: str
    category: str
    limit: datetime | None
    amount: int
    items: int
    reviews: tuple[Review, ...]

    @property
    def valid_delivery(self) -> bool:
        return (self.status == 'delivered' and self.receipt is not None
                and self.receipt >= self.purchase and self.end > self.purchase)

    @property
    def late(self) -> bool:
        return self.valid_delivery and self.receipt >= self.end


@dataclass(slots=True)
class Basket:
    sellers: Counter = field(default_factory=Counter)
    limits: set = field(default_factory=set)
    categories: Counter = field(default_factory=Counter)
    items: int = 0


@dataclass(slots=True)
class Dataset:
    orders: list[Order]
    sellers: dict[str, str]
    by_seller: dict[str, dict[str, int]]
    counts: dict[str, int]


def read_dataset(path: Path) -> Dataset:
    path = Path(path)
    if path.is_dir():
        path = path / "data/raw/brazilian-ecommerce-v2.zip"
    require(path.is_file(), "请指定原始 ZIP 路径，或含 data/raw 的旧项目目录")
    require(path.stat().st_size == SOURCE_BYTES, "原始压缩包体积不符，未处理")
    block = path.read_bytes()
    require(hashlib.sha256(block).hexdigest() == SOURCE_SHA256, "原始压缩包摘要不符，未处理")
    with ZipFile(io.BytesIO(block)) as z:
        # Read only the coarse geography needed for timing benchmarks.
        states = {r["customer_id"]: r["customer_state"] for r in rows(z, "customers")}
        sellers = {r["seller_id"]: r["seller_state"] for r in rows(z, "sellers")}
        products = {r["product_id"]: CATEGORY[r["product_category_name"]] for r in rows(z, "products")}
        raw = list(rows(z, "orders"))
        purchases = {r["order_id"]: parse(r["order_purchase_timestamp"]) for r in raw}
        require(len(raw) == len(purchases) == 99441 and all(purchases.values()), "订单唯一性或下单时间异常")
        require(len(sellers) == 3095 and len(states) == 99441 and len(products) == 32951, "维度表覆盖异常")
        buckets: dict[str, Basket] = defaultdict(Basket)
        seen_items = set()
        for r in rows(z, "order_items"):
            oid, sid = r["order_id"], r["seller_id"]
            key = (oid, r["order_item_id"])
            require(key not in seen_items and oid in purchases and sid in sellers, "商品行重复或引用缺失")
            seen_items.add(key)
            price = cents(r["price"])
            bag = buckets[oid]
            bag.items += 1
            bag.sellers[sid] += price
            bag.categories[products[r["product_id"]]] += price
            bag.limits.add(parse(r["shipping_limit_date"]))
        require(len(seen_items) == 112650, "商品行数不符")
        reviews = defaultdict(list)
        seen = valid = 0
        for i, r in enumerate(rows(z, "order_reviews")):
            seen += 1
            oid = r["order_id"]
            answer, created = parse(r["review_answer_timestamp"]), parse(r["review_creation_date"])
            if answer is None or created is None:
                continue
            review = Review(answer, created, int(r["review_score"]), r["review_id"], i)
            if valid_review(review, purchases[oid]):
                reviews[oid].append(review)
                valid += 1

    orders, by_seller = [], defaultdict(dict)
    totals = Counter(sourceOrders=len(raw), sourceItems=len(seen_items), sellers=len(sellers),
                     reviewRows=seen, validReviewRows=valid, ratedOrders=len(reviews))
    for row in raw:
        oid = row["order_id"]
        b = buckets.get(oid)
        merchant = ship_limit = None
        category = "未分类"
        if b:
            for sid, money in b.sellers.items():
                by_seller[sid][oid] = money
            if len(b.sellers) == 1:
                merchant = next(iter(b.sellers))
                if len(b.limits) == 1:
                    ship_limit = next(iter(b.limits))
                totals["singleSeller"] += 1
            else:
                totals["multipleSellers"] += 1
            category = min(b.categories, key=lambda name: (-b.categories[name], name))
        else:
            totals["noItems"] += 1
        estimated = parse(row["order_estimated_delivery_date"])
        require(estimated is not None, "缺少承诺日")
        end = datetime.combine(estimated.date(), datetime.min.time()) + DAY
        orders.append(Order(oid, purchases[oid], parse(row["order_approved_at"]),
                            parse(row["order_delivered_carrier_date"]),
                            parse(row["order_delivered_customer_date"]), end, row["order_status"],
                            merchant, sellers.get(merchant), states[row["customer_id"]], category,
                            ship_limit, sum(b.sellers.values()) if b else 0,
                            b.items if b else 0, tuple(reviews[oid]) if oid in reviews else ()))
    require(len(by_seller) == len(sellers), "商家覆盖异常")
    totals["itemCents"] = sum(o.amount for o in orders)
    require(totals["itemCents"] == sum(sum(v.values()) for v in by_seller.values()), "商品金额不守恒")
    return Dataset(orders, sellers, dict(by_seller), dict(totals))
