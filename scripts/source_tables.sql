-- Rebuild the four inputs used by crosscheck.sql from ordinary CSV columns.
-- Kept separate from the production Python dataclasses and their joins.
CREATE TABLE frozen.raw_items AS
  SELECT i.order_id, p.product_category_name, CAST(round(i.price*100) AS INTEGER) AS price_cents
    FROM frozen.items AS i JOIN frozen.products AS p USING (product_id);

CREATE TABLE frozen.fact_orders AS
WITH shipment AS (
  SELECT order_id,count(DISTINCT seller_id) AS seller_count,
         CASE WHEN count(DISTINCT seller_id)=1 THEN min(seller_id) END AS single_seller_id,
         min(shipping_limit_date) AS shipping_limit_min,max(shipping_limit_date) AS shipping_limit_max,
         sum(CAST(round(price*100) AS INTEGER)) AS item_amount_cents
    FROM frozen.items GROUP BY order_id
), answers AS (
  SELECT r.order_id,r.review_score,r.review_answer_timestamp,
         row_number() OVER (PARTITION BY r.order_id
          ORDER BY r.review_answer_timestamp DESC,r.review_creation_date DESC,r.review_id,r.rowid) AS pos
    FROM frozen.raw_reviews r JOIN frozen.orders o USING(order_id)
   WHERE CAST(r.review_score AS INTEGER) BETWEEN 1 AND 5
     AND r.review_answer_timestamp>=o.order_purchase_timestamp
     AND date(r.review_creation_date)>=date(o.order_purchase_timestamp)
), normalized AS (
  SELECT o.order_id, c.customer_state,s.single_seller_id,s.seller_count,
         coalesce(s.item_amount_cents,0) AS item_amount_cents,s.shipping_limit_min,s.shipping_limit_max,
         o.order_purchase_timestamp AS purchase_at,o.order_approved_at AS approved_at,
         o.order_delivered_carrier_date AS carrier_at,o.order_delivered_customer_date AS delivered_at,
         o.order_estimated_delivery_date AS estimated_at,
         a.order_id IS NOT NULL AS review_valid, CAST(a.review_score AS INTEGER) AS review_score,
         a.review_answer_timestamp AS review_answer_at,
         CASE WHEN o.order_status='delivered'
                AND o.order_delivered_customer_date>=o.order_purchase_timestamp
                AND date(o.order_estimated_delivery_date)>=date(o.order_purchase_timestamp)
              THEN 1 ELSE 0 END AS late_valid
    FROM frozen.orders o JOIN frozen.customers c USING(customer_id)
    LEFT JOIN shipment s USING(order_id) LEFT JOIN answers a ON o.order_id=a.order_id AND a.pos=1
)
SELECT *,CASE WHEN late_valid=1 THEN date(delivered_at)>date(estimated_at) END AS is_late,
       CASE WHEN late_valid=1 THEN CAST(max(0,julianday(date(delivered_at))-julianday(date(estimated_at))) AS INTEGER) END AS late_days
  FROM normalized;
CREATE UNIQUE INDEX frozen.fact_key ON fact_orders(order_id);
