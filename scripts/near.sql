-- Service-floor exploration. Identify the first n near-deadline candidates inside the same policy.
-- Compare membership, not the operator's slot order after individual swaps.
WITH base AS (
    SELECT r.batch,r.seq,v.due<48 AS near,
      CASE :pick WHEN 'age' THEN age_rank WHEN 'due' THEN due_rank
        WHEN 'ratio' THEN ratio_rank WHEN 'pressure' THEN pressure_rank END AS pos
    FROM ranked r JOIN visible v USING(batch,seq)
), numbered AS (
    SELECT *, SUM(near) OVER (PARTITION BY batch ORDER BY pos ROWS UNBOUNDED PRECEDING) AS near_pos
    FROM base
), trial AS (
    SELECT *, ROW_NUMBER() OVER(PARTITION BY batch ORDER BY (near=1 AND near_pos<=:target) DESC,pos) AS revised
    FROM numbered
), comparison AS (
    SELECT t.batch,t.near,pos<=:k AS old,revised<=:k AS proposed,
           y.event_hour>=0 AND CASE :cut WHEN 'signed' THEN y.receipt_hour>=0
                WHEN 'open' THEN y.receipt_hour<0 ELSE 1 END AS hit
    FROM trial t JOIN result y USING(batch,seq)
)
SELECT batch AS date, SUM(old) AS size,SUM(proposed) AS newSize,SUM(near) AS nearPool,
       SUM(proposed*(1-old)) AS changed,SUM(near*old) AS nearBefore,SUM(near*proposed) AS nearAfter,
       SUM(near*old*hit) AS nearHits,SUM(near*proposed*hit) AS afterNearHits,
       SUM(old*hit) AS beforeHits,SUM(proposed*hit) AS afterHits,
       SUM(proposed*(1-old)*hit) AS gained,SUM(old*(1-proposed)*hit) AS lost
FROM comparison GROUP BY batch ORDER BY batch;
