"""Small auditable ranking policies. Fits a regularized logit without external packages."""
from __future__ import annotations

from dataclasses import dataclass
from math import exp, fsum, log, log1p, sqrt
from statistics import fmean

from .shifts import Features, Shift
from .source import require

RIDGE = 20.0
CLOCK = ("urgency", "days", "long", "over", "preparation")
ROUTE = CLOCK + ("same", "typical", "beyond", "short")
MODELS = {"clock": CLOCK, "route": ROUTE, "trend": ROUTE + ("recent",),
          "pressure": ROUTE + ("pressure",), "short": CLOCK + ("pressure",)}
RULES = ("due", "age", "ratio")


def factors(f: Features) -> dict[str, float]:
    """Continuous transforms keep extreme observations from dominating the ordering."""
    v = f.view
    return {
        "urgency": log(184 / v.due),
        "days": log1p(v.age / 24),
        "long": min(4, max(0, (v.age / 24 - 14) / 7)),
        "over": min(10, max(0, v.delay / 24)),
        "preparation": log1p(min(v.prep, 30 * 24) / 24),
        "same": int(v.origin == v.dest),
        "typical": log1p(f.p75 / 24),
        "beyond": f.long_share / 1000,
        "short": min(3, max(0, (f.p75 - v.age - v.due) / 168)),
        "recent": f.recent / 1000,
        "pressure": f.pressure / 1000,
    }


def probability(z: float) -> float:
    return 1.0 / (1.0 + exp(-min(40, max(-40, z))))


def linear_solve(a: list[list[float]], b: list[float]) -> list[float]:
    """Gaussian elimination for the tiny positive definite Newton system."""
    n = len(b)
    mat = [r[:] + [value] for r, value in zip(a, b)]
    for j in range(n):
        k = max(range(j, n), key=lambda i: abs(mat[i][j]))
        mat[j], mat[k] = mat[k], mat[j]
        d = mat[j][j]
        require(abs(d) > 1e-12, "逻辑回归求解矩阵奇异")
        mat[j] = [v / d for v in mat[j]]
        for i in range(n):
            if i != j:
                c = mat[i][j]
                mat[i] = [v - c * w for v, w in zip(mat[i], mat[j])]
    return [r[-1] for r in mat]


@dataclass(frozen=True, slots=True)
class Logit:
    name: str
    intercept: float
    weights: tuple[float, ...]
    means: tuple[float, ...]
    scales: tuple[float, ...]
    steps: int

    def explain(self, f: Features) -> dict[str, float]:
        raw = factors(f)
        return {key: w * (raw[key] - m) / s for key, w, m, s in
                zip(MODELS[self.name], self.weights, self.means, self.scales, strict=True)}

    def score(self, f: Features) -> float:
        return self.intercept + fsum(self.explain(f).values())


def fit(shifts: list[Shift], name: str) -> Logit:
    """Minimize summed binary log loss + 0.5 * RIDGE * ||w||^2, intercept excluded."""
    names = MODELS[name]
    inputs = [(factors(x), int(week.results[x.view.key].event))
              for week in shifts if week.ready for x in week.features]
    require(len(inputs) > 1 and len({r[1] for r in inputs}) == 2, "训练样本不足")
    means = tuple(fmean(x[col] for x, _ in inputs) for col in names)
    scales = tuple(sqrt(fmean((x[col] - m)**2 for x, _ in inputs)) or 1
                   for col, m in zip(names, means))
    sample = [((1.0,) + tuple((x[col] - m) / s for col, m, s in zip(names, means, scales)), y)
              for x, y in inputs]
    n = len(names) + 1
    beta = [0.0] * n
    for step in range(1, 41):
        g = [0.0] * n
        h = [[0.0] * n for _ in range(n)]
        for x, y in sample:
            p = probability(fsum(a * b for a, b in zip(beta, x)))
            v = p * (1 - p)
            for j, a in enumerate(x):
                g[j] += a * (p - y)
                u = v * a
                for k in range(j + 1):
                    h[j][k] += u * x[k]
        for j in range(1, n):
            g[j] += RIDGE * beta[j]
            h[j][j] += RIDGE
            for k in range(j):
                h[k][j] = h[j][k]
        delta = linear_solve(h, g)
        beta = [b - d for b, d in zip(beta, delta)]
        if max(map(abs, delta)) < 1e-9:
            break
    else:
        raise ValueError("逻辑回归未收敛")
    # Freeze coefficients at the same precision used in the browser export.
    return Logit(name, round(beta[0], 10), tuple(round(w, 10) for w in beta[1:]),
                 tuple(round(x, 10) for x in means), tuple(round(x, 10) for x in scales), step)


def rank_key(f: Features, method: str, model: Logit | None = None):
    v = f.view
    ties = (v.due, -v.age, v.key)
    if method == "due":
        return ties
    if method == "age":
        return -v.age, v.due, v.key
    if method == "ratio":
        return (-(v.age + 24) / (v.due + 24), *ties)
    if model is None or method != model.name:
        raise ValueError("未知策略")
    return (-round(model.score(f), 8), *ties)


def ranked(week: Shift, method: str, model: Logit | None = None) -> list[Features]:
    return sorted(week.features, key=lambda f: rank_key(f, method, model))
