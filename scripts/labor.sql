-- Same weekly time limit, different work per task. No outcomes enter work assignment or time.
-- Long form keeps the four policies independent and uses the precomputed ordinal in each.
WITH lists AS (
    SELECT batch, seq, 'age' AS strategy, age_rank AS pos FROM ranked UNION ALL
    SELECT batch, seq, 'due', due_rank FROM ranked UNION ALL
    SELECT batch, seq, 'ratio', ratio_rank FROM ranked UNION ALL
    SELECT batch, seq, 'pressure', pressure_rank FROM ranked
), direction AS (
    SELECT l.*, CASE WHEN v.delay > 0 THEN 'merchant'
                     WHEN v.age > v.p75 THEN 'logistics'
                     WHEN v.due <= 64 THEN 'care'
                     ELSE 'watch' END AS team
    FROM lists l JOIN visible v USING(batch, seq)
), timed AS (
    SELECT *, SUM(:cost + CASE team
                        WHEN 'logistics' THEN :logistics WHEN 'merchant' THEN :merchant
                        WHEN 'care' THEN :care ELSE :watch END)
          OVER (PARTITION BY strategy, batch ORDER BY pos ROWS UNBOUNDED PRECEDING) AS elapsed
    FROM direction
), picked AS (
    SELECT * FROM timed WHERE elapsed<=:minutes
)
SELECT batch AS date, strategy, COUNT(*) AS checked, MAX(pos) AS lastPos,
       SUM(y.event_hour>=0 AND CASE :cut WHEN 'signed' THEN y.receipt_hour>=0
                    WHEN 'open' THEN y.receipt_hour<0 ELSE 1 END) AS hits,
       MAX(elapsed) AS minutes, SUM(team='logistics') AS logistics,
       SUM(team='merchant') AS merchant, SUM(team='care') AS care, SUM(team='watch') AS watch
FROM picked JOIN result y USING(batch, seq)
GROUP BY strategy,batch
ORDER BY batch,strategy;
