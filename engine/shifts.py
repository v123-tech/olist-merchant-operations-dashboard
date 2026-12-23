"""Single-entry operational queues. Outcome and feature data have distinct types."""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime
from math import ceil

from .source import DAY, HOUR, Order, require

START = datetime(2017, 1, 2, 8)
FIRST_FIT_END = datetime(2017, 11, 20, 8)
DEV_START = datetime(2017, 12, 18, 8)
FIT_END = datetime(2018, 2, 19, 8)
TEST_START = datetime(2018, 3, 19, 8)
TEST_END = datetime(2018, 8, 27, 8)
HORIZON = 14 * DAY
PRIMARY_K = 24
MIN_PEERS = 50


def shift_at(end: datetime) -> datetime:
    """Tue..next Mon (inclusive) belong to this Monday's 08:00 batch."""
    promise = end - DAY
    return promise - (((promise.weekday() - 1) % 7) + 1) * DAY + 8 * HOUR


@dataclass(frozen=True, slots=True)
class Visible:
    """Only observations available by t. Durations are rounded to completed hours."""
    key: str
    seller: str
    category: str
    origin: str
    dest: str
    due: int       # hours remaining until end
    age: int       # hours since carrier handoff
    prep: int      # approval to carrier, in hours
    delay: int     # signed hours relative to handoff deadline, rounded away from zero
    items: int


def screen(o: Order, t: datetime) -> tuple[str, Visible | None]:
    """The order of these rejections defines the mutually exclusive flow counts."""
    if o.purchase > t or o.approval is None or o.approval > t:
        return 'notApproved', None
    if o.seller is None:
        return 'notSingle', None
    if o.receipt is not None and o.receipt <= t:
        return 'received', None
    if any(r.answer <= t for r in o.reviews):
        return 'answered', None
    if (o.approval < o.purchase or o.limit is None or o.limit < o.approval or o.limit >= o.end
            or o.end <= o.purchase or o.origin is None):
        return 'invalid', None
    if o.carrier is None or o.carrier > t:
        return 'noHandoff', None
    if o.carrier < o.approval:
        return 'invalid', None
    gap = o.carrier - o.limit
    lag = ceil(abs(gap) / HOUR) * (1 if gap > 0 * HOUR else -1)
    return 'eligible', Visible(o.key, o.seller, o.category, o.origin, o.dest,
                               (o.end - t) // HOUR, (t - o.carrier) // HOUR,
                               (o.carrier - o.approval) // HOUR, lag, o.items)


@dataclass(frozen=True, slots=True)
class Result:
    event: bool
    answer_after: int | None   # hours to first qualifying low rating
    signed_after: int | None   # hours to receipt in the same observation horizon
    any_review: bool
    cancelled: bool            # only used after ranking for sensitivity checks
    delivered_final: bool


def outcome(o: Order, t: datetime) -> Result:
    """Fixed observation window. Never use the final chosen rating for this task."""
    stop = o.end + HORIZON
    observations = [r for r in o.reviews if t < r.answer < stop]
    matches = [r.answer for r in observations if r.score <= 2 and
               (o.receipt is None or r.answer < o.receipt)]
    signed = o.receipt if o.receipt is not None and t < o.receipt < stop else None
    return Result(bool(matches), (min(matches) - t) // HOUR if matches else None,
                  (signed - t) // HOUR if signed else None, bool(observations),
                  o.status == "canceled", o.valid_delivery)


@dataclass(frozen=True, slots=True)
class Features:
    view: Visible
    scope: int           # 0 origin+dest, 1 dest, 2 all, 3 cold start
    peers: int
    p50: int             # hours
    p75: int
    long_share: int      # per thousand, > current total handoff-to-promise hours
    recent: int          # per thousand, smoothed destination event rate
    recent_n: int
    seller_n: int
    seller_over: int
    pressure: int         # per thousand, smoothed 14-day destination non-receipt
    pressure_n: int
    missed: int


class History:
    """26 weeks of completed observation windows, cut strictly before scoring time."""
    def __init__(self, past: list[Order], last_fortnight: list[Order]):
        self.durations = defaultdict(list)
        self.sellers = defaultdict(Counter)
        self.pressure = defaultdict(Counter)
        # No label lag here: a receipt before a past deadline was already observable.
        for o in last_fortnight:
            if (o.seller is None or o.approval is None or o.approval < o.purchase
                    or o.carrier is None or not o.approval <= o.carrier < o.end):
                continue
            for dest in ("*", o.dest):
                self.pressure[dest]["n"] += 1
                self.pressure[dest]["miss"] += int(o.receipt is None or o.receipt >= o.end)
        for o in past:
            if (o.seller is None or o.approval is None or o.approval < o.purchase
                    or o.carrier is None or o.carrier < o.approval or o.carrier >= o.end + HORIZON
                    or o.limit is None or o.limit < o.approval or o.limit >= o.end):
                continue
            self.sellers[o.seller]["n"] += 1
            self.sellers[o.seller]["over"] += int(o.carrier > o.limit)
            if o.receipt is None or not o.carrier <= o.receipt < o.end + HORIZON:
                continue
            duration = (o.receipt - o.carrier) // HOUR
            for route in ((o.origin, o.dest), (None, o.dest), (None, None)):
                self.durations[route].append(duration)
        for items in self.durations.values():
            items.sort()

    def describe(self, v: Visible, recent: dict[str, Counter]) -> Features:
        routes = ((v.origin, v.dest), (None, v.dest), (None, None))
        for i, route in enumerate(routes):
            pool = self.durations.get(route, ())
            if len(pool) >= MIN_PEERS:
                break
        n = len(pool)
        if n < MIN_PEERS:
            # Cold start is represented explicitly. Such shifts are not used to fit.
            i, p50, p75, share = 3, 0, 0, 0
        else:
            p50 = pool[ceil(n / 2) - 1]
            p75 = pool[ceil(n * 0.75) - 1]
            share = round(1000 * (n - bisect_right(pool, v.age + v.due)) / n)
        total, local = recent["*"], recent[v.dest]
        base = total["event"] / total["n"] if total["n"] else 0
        smoothed = (local["event"] + 40 * base) / (local["n"] + 40)
        seller = self.sellers[v.seller]
        totals, dest = self.pressure["*"], self.pressure[v.dest]
        all_rate = totals["miss"] / totals["n"] if totals["n"] else 0
        pressure = (dest["miss"] + 40 * all_rate) / (dest["n"] + 40)
        return Features(v, i, n, p50, p75, share, round(1000 * smoothed),
                        local["n"], seller["n"], seller["over"],
                        round(1000 * pressure), dest["n"], dest["miss"])


@dataclass(slots=True)
class Shift:
    t: datetime
    counts: Counter
    features: list[Features]
    results: dict[str, Result]

    @property
    def ready(self):
        return bool(self.features) and all(x.scope != 3 for x in self.features)


def prepare(orders: list[Order], until: datetime = TEST_END) -> list[Shift]:
    """Records assigned by immutable promise date. History is never drawn from the future."""
    cohorts = defaultdict(list)
    ordered = sorted(orders, key=lambda o: o.end)
    ends = [x.end for x in ordered]
    for o in ordered:
        t = shift_at(o.end)
        if START <= t <= until:
            cohorts[t].append(o)
    shifts = []
    t = START
    while t <= until:
        counts, candidates = Counter(), []
        for o in cohorts[t]:
            reason, view = screen(o, t)
            counts[reason] += 1
            if view is not None:
                candidates.append(view)
        # Past cohort is defined by promised delivery end, never by future receipt.
        a = bisect_left(ends, t - HORIZON - 26 * 7 * DAY)
        b = bisect_left(ends, t - HORIZON)
        history = History(ordered[a:b], ordered[b:bisect_left(ends, t)])
        recent = defaultdict(Counter)
        for past in shifts[-13:]:
            if past.t + 22 * DAY >= t:
                continue
            for f in past.features:
                for dest in ("*", f.view.dest):
                    recent[dest]["n"] += 1
                    recent[dest]["event"] += int(past.results[f.view.key].event)
        features = [history.describe(v, recent) for v in candidates]
        selected = {x.view.key for x in features}
        results = {o.key: outcome(o, t) for o in cohorts[t] if o.key in selected}
        require(len(features) == len(results) == counts["eligible"], "班次出现重复单")
        shifts.append(Shift(t, counts, features, results))
        t += 7 * DAY
    return shifts
