-- 公开快照复算，SQLite 3.25+。由 replay_sql.py 在内存导入 visible 和 coef。
-- 先把排序物化。运行这一段时，数据库里还没有事后结果表。
CREATE TEMP TABLE ranked AS
WITH scores AS (
    SELECT v.batch, v.seq, v.due, v.age,
           (v.age + 24.0) / (v.due + 24.0) AS time_ratio,
           ROUND(c.offset_z
             + c.urgency     * natural_log(184.0 / v.due)
             + c.days        * log_one_plus(v.age / 24.0)
             + c.long        * MIN(4.0, MAX(0.0, (v.age / 24.0 - 14) / 7))
             + c.over_lag    * MIN(10.0, MAX(0.0, v.delay / 24.0))
             + c.preparation * log_one_plus(MIN(720, v.prep) / 24.0)
             + c.same        * (v.origin = v.dest)
             + c.typical     * log_one_plus(v.p75 / 24.0)
             + c.beyond      * v.longShare / 1000.0
             + c.short       * MIN(3.0, MAX(0.0, (v.p75 - v.age - v.due) / 168.0))
             + c.regional    * v.pressure / 1000.0, 8) AS model_z
    FROM visible v CROSS JOIN coef c
)
SELECT batch, seq,
       ROW_NUMBER() OVER (PARTITION BY batch ORDER BY age DESC, due, seq) AS age_rank,
       ROW_NUMBER() OVER (PARTITION BY batch ORDER BY due, age DESC, seq) AS due_rank,
       ROW_NUMBER() OVER (PARTITION BY batch ORDER BY time_ratio DESC, due, age DESC, seq) AS ratio_rank,
       ROW_NUMBER() OVER (PARTITION BY batch ORDER BY model_z DESC, due, age DESC, seq) AS pressure_rank
FROM scores;
CREATE UNIQUE INDEX rank_once ON ranked(batch, seq);

-- POST_RANK
-- 此时才导入事后结果 result。用同一名额比较同批名单，签收筛选只改变目标的计数。
WITH selected AS (
    SELECT r.batch, r.seq,
           (CASE :pick WHEN 'age' THEN age_rank WHEN 'due' THEN due_rank
              WHEN 'ratio' THEN ratio_rank WHEN 'pressure' THEN pressure_rank END) <= :k AS a,
           (CASE :base WHEN 'age' THEN age_rank WHEN 'due' THEN due_rank
              WHEN 'ratio' THEN ratio_rank WHEN 'pressure' THEN pressure_rank END) <= :k AS b,
           (y.event_hour >= 0 AND
               CASE :cut WHEN 'signed' THEN y.receipt_hour >= 0
                         WHEN 'open' THEN y.receipt_hour < 0 ELSE 1 END) AS target,
           (y.receipt_hour >= 0) AS inside, y.later
      FROM ranked r JOIN result y USING (batch, seq)
)
SELECT batch, COUNT(*) AS pool, SUM(target) AS events, SUM(a) AS seats, SUM(b) AS baseSeats,
       SUM(a * target) AS pickedHits, SUM(b * target) AS baseHits,
       SUM((a-b) * target) AS gap, SUM(a*b) AS shared,
       SUM(a*b*target) AS common, SUM(a*(1-b)*target) AS gained, SUM(b*(1-a)*target) AS lost,
       SUM((a-b)*target*inside) AS insideGap,
       SUM((a-b)*target*later) AS laterGap,
       SUM((a-b)*target*(1-inside-later)) AS absentGap
FROM selected
GROUP BY batch
ORDER BY batch;
