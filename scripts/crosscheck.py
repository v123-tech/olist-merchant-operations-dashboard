"""Verify the full queue with SQLite from the pinned ZIP or a frozen read-only DB."""
import csv
from io import TextIOWrapper
from zipfile import ZipFile
import argparse
from bisect import bisect_right
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
# Only the versioned Chinese translation table is shared with the new pipeline.
from engine.categories import CATEGORY

DB_HASH = '700f92d83d2f318cb29705f8a042e9961f956e1e80352bf70de68ced638c8853'


def check(test, message):
    if not test:
        raise AssertionError(message)


def digest(path):
    with path.open('rb') as fh:
        return hashlib.file_digest(fh,'sha256').hexdigest()


def summary(db, h):
    totals = db.execute("""
    SELECT count(*), sum(late_valid), sum(is_late=1), sum(review_valid=1),
           sum(item_amount_cents), sum(is_late=1 AND review_valid=1),
           sum(is_late=1 AND review_score<=2),
           sum(is_late=1 AND review_score<=2 AND review_answer_at<delivered_at)
      FROM frozen.fact_orders""").fetchone()
    counts, late = h["counts"], h["bands"][1:]
    check(tuple(totals) == (counts['sourceOrders'], sum(xs[0] for xs in h['bands']),
                           sum(xs[0] for xs in late), counts['ratedOrders'], counts['itemCents'],
                           sum(xs[1] for xs in late),sum(xs[2] for xs in late), sum(xs[4] for xs in late)),
          '总体或晚到评价分母不符')
    rows = db.execute("""
        SELECT CASE WHEN late_days=0 THEN 0 WHEN late_days<=2 THEN 1 WHEN late_days<=5 THEN 2
                    WHEN late_days<=10 THEN 3 WHEN late_days<=20 THEN 4 ELSE 5 END AS b,
               count(*),sum(review_valid),sum(review_score<=2),sum(review_answer_at < delivered_at),
               sum(review_score<=2 AND review_answer_at<delivered_at)
          FROM frozen.fact_orders WHERE late_valid=1 GROUP BY b ORDER BY b""")
    check([list(r[1:]) for r in rows] == h["bands"], "评价时点分箱不符")
    return list(totals)


def verify_queue(db, codes, payload):
    q = db.execute("SELECT count(*) FROM queue").fetchone()[0]
    check(q == sum(len(w["rows"]) for w in payload["weeks"]), "总候选数不符")
    states, categories = payload['states'], payload['categories']
    for batch in payload['weeks']:
        t = batch['date'] + ' 08:00:00'
        ratios = {r[0]: (r[1], r[2]) for r in db.execute("""
            SELECT dst, count(*), sum(signed IS NULL OR signed >= cutoff)
            FROM solo WHERE cutoff>=datetime(?1,'-14 days') AND cutoff<?1
             AND purchase<=approved AND approved<=handoff AND handoff<cutoff GROUP BY dst""", (t,))}
        global_rate = sum(k[1] for k in ratios.values()) / sum(k[0] for k in ratios.values())
        counts, durations = defaultdict(lambda:[0,0]), defaultdict(list)
        prior = db.execute("""
            SELECT sid,src,dst,handoff>deadline AS late_ship,
                   CASE WHEN signed>=handoff AND signed<datetime(cutoff,'+14 days')
                   THEN (unixepoch(signed)-unixepoch(handoff))/3600 END AS duration
              FROM solo
             WHERE cutoff>=datetime(?1,'-196 days') AND cutoff<datetime(?1,'-14 days')
               AND purchase<=approved AND approved<=handoff AND handoff<datetime(cutoff,'+14 days')
               AND approved<=deadline AND deadline<cutoff
             ORDER BY duration""",(t,))
        for sid,src,dst,over,duration in prior:
            counts[sid][0] += 1
            counts[sid][1] += over
            if duration is not None:
                durations[src,dst].append(duration)
                durations[dst].append(duration)
                durations['*'].append(duration)
        observed = db.execute("SELECT * FROM queue WHERE t=? ORDER BY oid",(t,)).fetchall()
        check(len(observed)==len(batch["rows"]), "周候选数不符 " + batch['date'])
        check([i for i,r in enumerate(observed,1) if r['after_horizon']] == batch["later"], "窗后签收不符")
        for pos,(r, row) in enumerate(zip(observed,batch["rows"])):
            src, dst = r['src'], r['dst']
            for level, lookup in enumerate(((src,dst),dst,'*')):
                times = durations[lookup]
                if len(times)>=50:
                    break
            n = len(times)
            long_cases = n-bisect_right(times,r['age']+r['due'])
            number, missed = ratios.get(dst,(0,0))
            expected = [codes[r["sid"]], categories.index(r["category"]), states.index(src), states.index(dst),
                        r['due'],r['age'],r['prep'],r['lag'],level,n,times[(3*n-1)//4],
                        round(1000 * long_cases / n), *counts[r['sid']],
                        round(1000*((missed + 40*global_rate)/(number+40))),number,missed,
                        r['low_hour'],r['signed_hour'],r['answered']]
            if row != expected:
                different = [payload["fields"][i] for i,(x,y) in enumerate(zip(row,expected)) if x!=y]
                raise AssertionError(f"{t[:10]} row {pos+1} differed on {different}")
    return q


def verify_sellers(db,codes,payload):
    rows = db.execute("""
    WITH x AS (
      SELECT sid,category,sum(cents) AS amount FROM audit_population GROUP BY sid,category
    ), z AS (
      SELECT sid,category,row_number() OVER (PARTITION BY sid ORDER BY amount DESC,category) AS r FROM x
    )
    SELECT a.sid, z.category, count(*),sum(cents),sum(over),sum(late),sum(over*late)
      FROM audit_population a JOIN z ON a.sid=z.sid AND z.r=1
     GROUP BY a.sid HAVING count(*)>=30""")
    by_id = {sid: [codes[sid], payload['categories'].index(cat), *counts] for sid,cat,*counts in rows}
    # Reconstruct leave-seller-out peers using SQL window counts. No per-order
    # function from the main estimator participates in this check.
    by_group = ['season,src,dst', 'season,dst', 'season', '']
    cols = []
    for i, group in enumerate(by_group):
        wide = ('PARTITION BY '+group) if group else ''
        own = 'PARTITION BY sid' + (','+group if group else '')
        cols.extend([f'{fn} OVER ({wide}) - {fn} OVER ({own}) AS {name}{i}'
                     for fn, name in [('count(*)','n'), ('sum(late)','k')]])
    proc = ("WITH sample AS (SELECT sid," + ",".join(cols) + " FROM audit_population),"
            "matched AS (SELECT *, CASE WHEN n0>=30 THEN 0 WHEN n1>=30 THEN 1 WHEN n2>=30 THEN 2 ELSE 3 END AS depth FROM sample) "
            "SELECT sid,sum(CASE depth WHEN 0 THEN 1.0*k0/n0 WHEN 1 THEN 1.0*k1/n1 WHEN 2 THEN 1.0*k2/n2 ELSE 1.0*k3/n3 END),"
            "sum(depth=0),sum(depth=1),sum(depth=2),sum(depth=3) FROM matched GROUP BY sid HAVING count(*)>=30")
    for sid,exp,*levels in db.execute(proc):
        by_id[sid].extend([round(exp,4),*levels])
    result = sorted(by_id.values())
    check(result == payload['history']['sellers'], "商家逐项口径或对照层级不符")
    return len(result)


def attach_zip(conn, path):
    """Load only the columns used by the independent SQL, in memory."""
    wanted = {
        "orders": ("orders", "order_id customer_id order_status order_purchase_timestamp "
                   "order_approved_at order_delivered_carrier_date order_delivered_customer_date "
                   "order_estimated_delivery_date"),
        "items": ("order_items", "order_id product_id seller_id shipping_limit_date price"),
        "raw_reviews": ("order_reviews", "review_id order_id review_score review_creation_date review_answer_timestamp"),
        "products": ("products", "product_id product_category_name"),
        "customers": ("customers", "customer_id customer_state"),
        "raw_sellers": ("sellers", "seller_id seller_state"),
    }
    conn.execute("ATTACH DATABASE ':memory:' AS frozen")
    with ZipFile(path) as archive:
        for table, (file, names) in wanted.items():
            columns = names.split()
            fields = ','.join(col+' TEXT' for col in columns)
            conn.execute(f"CREATE TABLE frozen.{table}({fields})")
            with archive.open(f"olist_{file}_dataset.csv") as data:
                reader = csv.DictReader(TextIOWrapper(data, encoding='utf-8-sig', newline=''))
                rows = (tuple(row[c] or None for c in columns) for row in reader)
                conn.executemany(f"INSERT INTO frozen.{table} VALUES ({','.join('?' for c in columns)})", rows)
    conn.executescript((ROOT/'scripts/source_tables.sql').read_text(encoding='utf-8'))


def main():
    cli = argparse.ArgumentParser(description="用公开原始数据或现有只读库独立核对订单与商家")
    files = cli.add_mutually_exclusive_group(required=True)
    files.add_argument('--source', type=Path, help="Olist 第 2 版 ZIP")
    files.add_argument('--db', type=Path, help="可选的历史核对库")
    cli.add_argument('--record', action='store_true')
    args = cli.parse_args()
    path=(args.source or args.db).resolve()
    before=digest(path)
    expected=json.loads((ROOT/'evidence/audit.json').read_bytes())['input']['sha256'] if args.source else DB_HASH
    check(before==expected, "原文件摘要不符，请核对输入文件")
    snapshot = ROOT / 'src/snapshot.json'
    payload=json.loads(snapshot.read_bytes())
    with sqlite3.connect(':memory:',uri=True) as conn:
        conn.row_factory=sqlite3.Row
        conn.execute("PRAGMA temp_store=MEMORY")
        if args.source:
            attach_zip(conn, path)
        else:
            conn.execute("ATTACH DATABASE ? AS frozen", (path.as_uri()+'?immutable=1&mode=ro',))
        conn.execute('CREATE TABLE labels(source TEXT PRIMARY KEY,category TEXT NOT NULL)')
        conn.executemany('INSERT INTO labels VALUES (?,?)', CATEGORY.items())
        conn.executescript(Path(__file__).with_suffix('.sql').read_text(encoding='utf-8'))
        seller_ids = [r[0] for r in conn.execute("SELECT seller_id FROM frozen.raw_sellers")]
        codes = {s: idx+1 for idx, s in enumerate(sorted(seller_ids, key=lambda k: hashlib.sha256(
            ('Miaodian/v3/'+k).encode('ascii')).hexdigest()))}
        totals=summary(conn,payload['history'])
        queue=verify_queue(conn,codes,payload)
        sellers=verify_sellers(conn,codes,payload)
    after=digest(path)
    check(before==after, "输入文件内容发生变化")
    origin = ({"sourceSha256":before,"inMemory":True} if args.source else
              {"databaseReadOnly":True,"databaseSha256Before":before,"databaseSha256After":after})
    record = {"verified":True, **origin, "snapshotSha256":digest(snapshot),
              "populationTotals":totals,"reviewBands":6,"candidateRowsCompared":queue,
              "fieldsPerRow":len(payload['fields']),"sellersCompared":sellers,
              "receiptsAfterWindow":sum(len(w["later"]) for w in payload["weeks"]),
              "includesLeaveSellerOutComparison":True}
    raw = json.dumps(record,ensure_ascii=False,indent=2)+'\n'
    target=ROOT/'evidence'/('source-sql-check.json' if args.source else 'legacy-sql-check.json')
    if args.record:
        target.write_bytes(raw.encode())
    else:
        check(record==json.loads(target.read_bytes()), "核对结果与仓库记录不一致")
    print(raw)


if __name__=='__main__':
    main()
