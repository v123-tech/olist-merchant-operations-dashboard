-- Independent reconstruction from the frozen reference database. Base database is
-- attached read-only. All intermediates live in a separate in-memory database.
CREATE TABLE answer AS
SELECT r.order_id, min(review_answer_timestamp) AS first_answer,
       min(CASE WHEN cast(r.review_score AS integer) <= 2 AND
          (f.delivered_at IS NULL OR r.review_answer_timestamp < f.delivered_at)
          THEN r.review_answer_timestamp END) AS first_low_before
  FROM frozen.raw_reviews r
  JOIN frozen.fact_orders f ON f.order_id = r.order_id
 WHERE cast(r.review_score AS integer) BETWEEN 1 AND 5
   AND r.review_answer_timestamp >= f.purchase_at
   AND date(r.review_creation_date) >= date(f.purchase_at)
 GROUP BY r.order_id;
CREATE UNIQUE INDEX answer_idx ON answer(order_id);

CREATE TABLE primary_category AS
WITH amounts AS (
    SELECT i.order_id, c.category, sum(i.price_cents) AS price
      FROM frozen.raw_items i
      JOIN labels c ON c.source = coalesce(i.product_category_name,'')
     GROUP BY i.order_id, c.category
), numbered AS (
    SELECT order_id, category, row_number() OVER (PARTITION BY order_id ORDER BY price DESC, category) AS rn
      FROM amounts
)
SELECT order_id,category FROM numbered WHERE rn=1;
CREATE UNIQUE INDEX cat_idx ON primary_category(order_id);

CREATE TABLE solo AS
SELECT f.order_id AS oid, f.single_seller_id AS sid, s.seller_state AS src,
       f.customer_state AS dst, c.category, f.item_amount_cents AS cents, f.late_valid AS valid,
       f.is_late AS late, f.purchase_at AS purchase, f.approved_at AS approved,
       f.carrier_at AS handoff, f.shipping_limit_min AS deadline, f.delivered_at AS signed,
       datetime(date(f.estimated_at),'+1 day') AS cutoff,
       strftime('%Y',f.estimated_at) || cast((cast(strftime('%m',f.estimated_at) AS integer)-1)/3 AS integer) AS season,
       a.first_answer, a.first_low_before
  FROM frozen.fact_orders f
  JOIN frozen.raw_sellers s ON s.seller_id = f.single_seller_id
  JOIN primary_category c ON c.order_id = f.order_id
  LEFT JOIN answer a ON a.order_id = f.order_id
 WHERE f.seller_count = 1 AND f.shipping_limit_min = f.shipping_limit_max;
CREATE INDEX deadline_idx ON solo(cutoff);

-- Shift day is independently generated, then joined to each 7-day deadline set.
CREATE TABLE queue AS
WITH RECURSIVE shifts(t) AS (
    SELECT '2018-03-19 08:00:00'
    UNION ALL
    SELECT datetime(t, '+7 days') FROM shifts WHERE t < '2018-08-27 08:00:00'
)
SELECT shifts.t, f.oid, f.sid, f.src, f.dst, f.category,
    (unixepoch(cutoff)-unixepoch(t))/3600 AS due,
    (unixepoch(t)-unixepoch(handoff))/3600 AS age,
    (unixepoch(handoff)-unixepoch(approved))/3600 AS prep,
    (unixepoch(handoff)-unixepoch(deadline)+CASE WHEN handoff>=deadline THEN 3599 ELSE -3599 END)/3600 AS lag,
    CASE WHEN f.first_low_before < datetime(cutoff,'+14 days')
         THEN (unixepoch(f.first_low_before)-unixepoch(t))/3600 ELSE -1 END AS low_hour,
    CASE WHEN signed < datetime(cutoff,'+14 days')
         THEN (unixepoch(signed)-unixepoch(t))/3600 ELSE -1 END AS signed_hour,
    CASE WHEN first_answer < datetime(cutoff,'+14 days') THEN 1 ELSE 0 END AS answered,
    CASE WHEN signed >= datetime(cutoff,'+14 days') THEN 1 ELSE 0 END AS after_horizon
FROM shifts JOIN solo f
  ON f.cutoff BETWEEN datetime(t,'+40 hours') AND datetime(t,'+184 hours')
WHERE f.purchase <= f.approved AND f.approved <= f.handoff AND f.handoff <= t
  AND f.deadline >= f.approved AND f.deadline < f.cutoff
  AND (f.signed IS NULL OR f.signed > t)
  AND (f.first_answer IS NULL OR f.first_answer > t);
CREATE UNIQUE INDEX once_per_batch ON queue(oid);

CREATE TABLE audit_population AS
SELECT *, CASE WHEN handoff>deadline THEN 1 ELSE 0 END AS over
FROM solo
WHERE valid = 1 AND purchase<=approved AND approved<=handoff AND handoff<=signed
  AND approved <= deadline AND deadline < cutoff;
CREATE INDEX seller_ref ON audit_population(sid);
