"""Reproduce the anonymous lists and budgets in SQLite. Needs neither ZIP nor legacy DB."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
NAMES = ("age", "due", "ratio", "pressure")
MODEL_COLUMNS = ("urgency", "days", "long", "over", "preparation", "same",
                 "typical", "beyond", "short", "pressure")


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def evidence(name):
    return json.loads((ROOT / "evidence" / name).read_bytes())


def build(db):
    raw = (ROOT / "src/snapshot.json").read_bytes()
    check(digest(raw) == evidence("audit.json")["snapshot"]["sha256"], "快照摘要不符")
    payload = json.loads(raw)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA temp_store=MEMORY")
    db.create_function("natural_log", 1, math.log, deterministic=True)
    db.create_function("log_one_plus", 1, math.log1p, deterministic=True)
    db.execute("""CREATE TABLE visible(
        batch TEXT, seq INT, due INT, age INT, origin INT, dest INT, prep INT, delay INT,
        p75 INT, longShare INT, pressure INT, PRIMARY KEY(batch, seq))""")
    db.execute("""CREATE TABLE coef(
        offset_z REAL, urgency REAL, days REAL, long REAL, over_lag REAL, preparation REAL,
        same REAL, typical REAL, beyond REAL, short REAL, regional REAL)""")
    model = payload["model"]
    check(tuple(model["columns"]) == MODEL_COLUMNS, "模型字段顺序改变")
    # 等价地把标准化系数换回原变量单位。SQL 负责十项变换、打分与排序。
    coeffs = [w / s for w, s in zip(model["weights"], model["scales"], strict=True)]
    offset = model["intercept"] - math.fsum(c * m for c, m in zip(coeffs, model["means"], strict=True))
    db.execute("INSERT INTO coef VALUES(?,?,?,?,?,?,?,?,?,?,?)", (offset, *coeffs))
    cols = ["due", "age", "origin", "dest", "prep", "delay", "p75", "longShare", "pressure"]
    pos = [payload["fields"].index(c) for c in cols]
    db.executemany("INSERT INTO visible VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                   ((w["date"], i, *(row[j] for j in pos))
                    for w in payload["weeks"] for i, row in enumerate(w["rows"], 1)))
    sql = Path(__file__).with_name("replay.sql").read_text(encoding="utf-8")
    rank_sql, paired_sql = sql.split("-- POST_RANK")
    db.executescript(rank_sql)
    references = evidence("ranking-sha256.json")
    checks = 0
    check(len(references) == len(payload["weeks"]) == 24, "早班数量异常")
    for w in references:
        for key in NAMES:  # key is from the fixed tuple above
            order = db.execute(f"SELECT seq FROM ranked WHERE batch=? ORDER BY {key}_rank", (w["date"],))
            seq = ",".join(str(r[0]) for r in order)
            check(digest(seq.encode()) == w[key], f"{w['date']} {key} 名次不一致")
            checks += 1
    db.execute("""CREATE TABLE result(
        batch TEXT, seq INT, event_hour INT, receipt_hour INT, later INT,
        PRIMARY KEY(batch, seq), CHECK(NOT (receipt_hour >= 0 AND later=1)))""")
    ev, receipt = (payload["fields"].index(k) for k in ("eventHour", "receiptHour"))
    for w in payload["weeks"]:
        later = set(w["later"])
        db.executemany("INSERT INTO result VALUES(?,?,?,?,?)", (
            (w["date"], i, row[ev], row[receipt], int(i in later)) for i, row in enumerate(w["rows"], 1)))
    return paired_sql, {"snapshotSha256": digest(raw), "checkedListHashes": checks}


def compare(db, sql, pick="age", base="due", minutes=120, cost=5, cut="all", weeks=False):
    check(pick in NAMES and base in NAMES and pick != base, "请使用两种不同的有效策略")
    check(cut in ("all", "signed", "open"), "目标范围无效")
    check(minutes in range(30, 481, 30) and cost in (3, 5, 10), "工时配置无效")
    config = dict(pick=pick, base=base, k=minutes//cost, cut=cut, minutes=minutes, cost=cost)
    records = [dict(r) for r in db.execute(sql, config)]
    for r in records:
        check(r["seats"] == r["baseSeats"] == min(config["k"], r["pool"]), "两表名额不相同")
        check(r["gap"] == r["gained"] - r["lost"] == r["insideGap"] + r["laterGap"] + r["absentGap"],
              "净差拆分不一致")
    totals = {k: sum(row[k] for row in records) for k in records[0] if k != "batch"}
    totals["wins"] = sum(r["gap"] > 0 for r in records)
    totals["ties"] = sum(r["gap"] == 0 for r in records)
    totals["losses"] = sum(r["gap"] < 0 for r in records)
    totals["first12"] = sum(r["gap"] for r in records[:12])
    totals["last12"] = sum(r["gap"] for r in records[12:])
    result = {"config": config, "totals": totals}
    if weeks:
        result["weekly"] = records
    return result


TEAMS = ("logistics", "merchant", "care", "watch")


def labor(db, extra, minutes=120, cost=5, cut="all", weeks=False):
    check(len(extra) == 4 and all(type(n) is int and 0 <= n <= 15 for n in extra), "每项追加 0 至 15 分钟")
    check(minutes in range(30, 481, 30) and cost in (3, 5, 10) and cut in ("all", "signed", "open"),
          "试算配置无效")
    times = dict(zip(TEAMS, extra, strict=True))
    params = dict(minutes=minutes, cost=cost, cut=cut, **times)
    sql = Path(__file__).with_name("labor.sql").read_text(encoding="utf-8")
    weekly = {name: [] for name in NAMES}
    for raw in db.execute(sql, params):
        row = dict(raw)
        strategy = row.pop("strategy")
        row["byTeam"] = {t: row.pop(t) for t in TEAMS}
        check(sum(row["byTeam"].values()) == row["checked"] == row.pop("lastPos"), "试算未连续取单")
        check(row["minutes"] == cost * row["checked"] + sum(times[t]*row["byTeam"][t] for t in TEAMS),
              "工时分解不符")
        weekly[strategy].append(row)
    totals = {}
    for name, records in weekly.items():
        check(len(records) == 24, "试算缺失班次")
        result = {k: sum(r[k] for r in records) for k in ("checked", "hits", "minutes")}
        result["byTeam"] = {t: sum(r["byTeam"][t] for r in records) for t in TEAMS}
        if weeks:
            result["weekly"] = records
        totals[name] = result
    return {"config": {"minutes": minutes, "cost": cost, "cut": cut, "extra": times}, "totals": totals}


def reserve(db, pick="age", percent=50, minutes=120, cost=5, cut="all", weeks=False):
    check(pick in NAMES and minutes in range(30,481,30) and cost in (3,5,10), "策略或预算无效")
    check(cut in ("all","open","signed") and percent in (0,25,50,75,100), "试排配置无效")
    k = minutes//cost
    target = math.ceil(k*percent/100)
    config = dict(pick=pick, percent=percent, minutes=minutes, cost=cost, cut=cut)
    sql = Path(__file__).with_name("near.sql").read_text(encoding="utf-8")
    records = [dict(r) for r in db.execute(sql, dict(config,k=k,target=target))]
    for row in records:
        check(row.pop("newSize") == row["size"], "预留不能改变总名额")
        check(row["nearAfter"] == max(row["nearBefore"], min(row["nearPool"],target)), "预留不符")
        check(row["nearAfter"] - row["nearBefore"] == row["changed"], "调换方向不符")
        check(row["afterHits"]-row["beforeHits"] == row["gained"]-row["lost"], "调换差值不符")
    totals = {k: sum(r[k] for r in records) for k in records[0] if k!="date"}
    result = dict(config=config, target=target, totals=totals, changedWeeks=sum(r["changed"]>0 for r in records))
    if weeks:
        result["weekly"] = records
    return result


def record(db, sql, meta):
    scenarios = [compare(db, sql, cut=cut) for cut in ("all", "signed", "open")]
    scenarios.extend([compare(db, sql, "pressure", "age", minutes=m) for m in (120, 300)])
    check([s["totals"]["gap"] for s in scenarios] == [35, -5, 40, -30, 18], "业务复核未通过")
    report = dict(meta, scenarios=scenarios)
    (ROOT / "evidence/independent-sql.json").write_bytes(
        (json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode())
    trials = [labor(db, [n, 0, 0, 0]) for n in (0, 1, 2, 3, 4, 5, 10, 15)]
    trials.extend([labor(db, [0, 3, 0, 0]), labor(db, [1, 5, 6, 2], 90, 3, "signed"),
                   labor(db, [2, 5, 0, 3], 300, 10, "open"), labor(db, [15]*4, 30, 10)])
    # Every combination of the two controls in the published tool.
    trials.extend(labor(db, [extra, 0, 0, 0], minutes)
                  for minutes in (30, 60, 90) for extra in range(6))
    (ROOT / "evidence/labor-sql.json").write_bytes(
        (json.dumps(dict(meta, scenarios=trials), ensure_ascii=False, indent=2) + "\n").encode())
    tests = [reserve(db, name, p) for name in NAMES for p in (0,25,50,75,100)]
    tests.extend([reserve(db, "pressure", 75, 30, 10, "signed"), reserve(db, "ratio", 25, 480, 3, "open")])
    (ROOT / "evidence/near-sql.json").write_bytes(
        (json.dumps(dict(meta, exploratory=True, scenarios=tests), ensure_ascii=False, indent=2) + "\n").encode())


def main():
    p = argparse.ArgumentParser(description="在内存 SQLite 对公开快照重新打分、排序与核对名额")
    p.add_argument("--pick", choices=NAMES, default="age")
    p.add_argument("--base", choices=NAMES, default="due")
    p.add_argument("--minutes", type=int, choices=range(30, 481, 30), default=120)
    p.add_argument("--cost", type=int, choices=(3, 5, 10), default=5)
    p.add_argument("--cut", choices=("all", "signed", "open"), default="all")
    p.add_argument("--weeks", action="store_true", help="同时显示每周结果")
    modes = p.add_mutually_exclusive_group()
    modes.add_argument("--extra", type=int, nargs=4, metavar=("物流", "商家", "客服", "观察"),
                   help="切换为四策略工时试算，按顺序给出四种方向额外分钟数")
    modes.add_argument("--reserve", type=int, choices=(0,25,50,75,100), help="为所选策略预留临期名额百分比")
    p.add_argument("--record", action="store_true", help="更新固定名额、追加工时与临期试排的 SQL 记录")
    args = p.parse_args()
    with sqlite3.connect(":memory:") as db:
        sql, meta = build(db)
        if args.extra is not None:
            out = labor(db, args.extra, args.minutes, args.cost, args.cut, args.weeks)
        elif args.reserve is not None:
            out = reserve(db, args.pick, args.reserve, args.minutes, args.cost, args.cut, args.weeks)
        else:
            out = compare(db, sql, args.pick, args.base, args.minutes, args.cost, args.cut, args.weeks)
        if args.record:
            record(db, sql, meta)
        print(json.dumps(dict(meta, **out), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
