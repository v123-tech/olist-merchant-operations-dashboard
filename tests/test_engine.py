"""Portable tests. No ZIP, private SQLite file or network required."""
import dataclasses
import json
from datetime import datetime, timedelta
from pathlib import Path
import re
import tempfile
import unittest

from engine.categories import CATEGORY
from engine.source import DAY, HOUR, Order, Review, latest, valid_review, read_dataset, cents
from engine.shifts import (HORIZON, History, shift_at, screen, outcome, prepare, FIT_END, DEV_START,
                           FIRST_FIT_END, TEST_START, TEST_END)
from engine.policy import probability, fit, linear_solve, ranked
from engine.compare import split_before
from engine.diagnosis import stage, Peers, band
from engine.evaluation import resample_blocks
from scripts.asof import rewind
from engine.followup import track

ROOT = Path(__file__).resolve().parents[1]
T = TEST_START
SEC = timedelta(seconds=1)


def base(**kwargs):
    seed = Order("x", T-20*DAY, T-19*DAY, T-15*DAY, T+4*DAY, T+40*HOUR, "delivered",
                 "s1", "SP", "RJ", "数码家电", T-14*DAY, 1099, 2, ())
    return dataclasses.replace(seed, **kwargs)


def answer(t, score=1, label='b', line=1):
    return Review(t, T-1*DAY, score, label, line)


class FrozenContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = (ROOT/'src/snapshot.json').read_bytes()
        cls.data = json.loads(cls.raw)
        cls.report = json.loads((ROOT/'evidence/out-of-time.json').read_bytes())

    def test_frozen_input_rejected_before_use(self):
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/'fake.zip'
            f.write_bytes(b'not an archive')
            with self.assertRaisesRegex(ValueError,'体积'):
                read_dataset(f)

    def test_event_rewind_physically_removes_future_and_current_state(self):
        orders=[base(purchase=T+HOUR),
                base(key="prior", carrier=T, reviews=(answer(T),answer(T+HOUR))),
                base(key="partial", approval=T+HOUR, carrier=T+DAY, receipt=None),
                base(key="signed", receipt=T)]
        visible,removed=rewind(orders,T)
        self.assertEqual([o.key for o in visible],["prior","partial","signed"])
        self.assertTrue(all(o.status=="" for o in visible))
        self.assertEqual(visible[0].carrier,T)
        self.assertEqual(visible[0].reviews,(answer(T),))
        self.assertIsNone(visible[0].receipt)
        self.assertIsNone(visible[1].approval)
        self.assertIsNone(visible[1].carrier)
        self.assertEqual(visible[2].receipt,T)
        self.assertEqual(removed,dict(futurePurchases=1,approvals=1,handoffs=1,receipts=1,answers=1,removedStatuses=3))
        self.assertEqual(orders[1].status,"delivered")
        self.assertEqual(orders[1].receipt,T+4*DAY)

    def test_rewind_receipt_bound_to_public_snapshot(self):
        import hashlib
        receipt=json.loads((ROOT/"evidence/asof-audit.json").read_bytes())
        self.assertEqual(receipt["snapshotSHA256"],hashlib.sha256(self.raw).hexdigest())
        self.assertEqual(receipt["visibleFields"],self.data["fields"][:-3])
        self.assertEqual(receipt["fieldValuesCompared"],6781*17)
        self.assertTrue(receipt["developmentReproducedAtTestStart"])
        self.assertTrue(receipt["frozenFitReproducedAtTestStart"])
        for w,r in zip(self.data["weeks"],receipt["weeks"],strict=True):
            self.assertEqual(w["date"],r["date"])
            self.assertEqual(len(w["rows"]),r["candidates"])
            self.assertEqual(r["matchedRankings"],4)
            self.assertTrue(r["allFutureLabelsAbsent"])
            self.assertEqual(r["masked"]["futurePurchases"]+r["masked"]["removedStatuses"],99441)

    def test_population_and_cents(self):
        h=self.data['history']
        self.assertEqual(h['counts']['itemCents'],1359164370)
        self.assertEqual(sum(h['counts'][k] for k in ('singleSeller','multipleSellers','noItems')),99441)
        self.assertEqual(h['counts']['sourceItems'],112650)
        self.assertEqual(h['counts']['sellers'],3095)
        self.assertEqual(h['counts']['ratedOrders'],98612)
        self.assertEqual(sum(r[0] for r in h['stages'].values()),96470)
        self.assertEqual(sum(r[1] for r in h['stages'].values()),6534)
        self.assertEqual(sum(r[4] for r in h['bands'][1:]),3612)

    def test_merchant_invariants(self):
        h=self.data['history']
        self.assertEqual(len(h['sellers']),604)
        self.assertEqual(len(set(r[0] for r in h['sellers'])),604)
        self.assertEqual(h['smallOrders']+sum(r[2] for r in h['sellers']),93757)
        for sid,cat,n,amt,over,late,both,expected,*levels in h['sellers']:
            self.assertEqual(n,sum(levels))
            self.assertGreaterEqual(n,30)
            self.assertLessEqual(both,min(over,late))
            self.assertLessEqual(over+late-both,n)
            self.assertTrue(0<=expected<=n)
            self.assertTrue(0<sid<=3095 and 0<=cat<13 and amt>0)

    def test_export_has_no_source_keys(self):
        text=self.raw.decode()
        self.assertNotRegex(text,r'[0-9a-f]{32}|order_id|seller_id|review_comment|customer_id|zip_code|geolocation')
        self.assertNotRegex(text,r'\d{2}:\d{2}:\d{2}')
        self.assertEqual(len(self.data['fields']),20)
        for w in self.data['weeks']:
            for r in w['rows']:
                self.assertTrue(len(r)==20 and all(type(x) is int for x in r))
                self.assertGreaterEqual(r[9],50)
                self.assertLessEqual(r[13],r[12])
                self.assertLessEqual(r[16],r[15])
                if r[17]>=0:
                    self.assertEqual(r[19],1)
                    self.assertTrue(r[18]<0 or r[18]>=r[17])
                    self.assertLess(r[17],r[4]+14*24)

    def test_later_receipts_cannot_leak_into_order_fields(self):
        report=json.loads((ROOT/'evidence/sensitivity.json').read_bytes())
        self.assertEqual(sum(self.data["scopeEvents"].values()),2186)
        self.assertEqual(self.data["scopeEvents"]["noHandoff"],371)
        rows=events=0
        for week in self.data["weeks"]:
            self.assertEqual(sorted(set(week['later'])),week['later'])
            for index in week['later']:
                self.assertTrue(0<index<=len(week["rows"]))
                row=week["rows"][index-1]
                self.assertEqual(row[18],-1)
                rows+=1
                events+=int(row[17]>=0)
        self.assertEqual((rows,events),(560,399))
        for key,x in report["followUp"].items():
            old=self.report["pool"] if key=="pool" else self.report["totals"][key]
            self.assertEqual(sum(x[k+"Count"] for k in ("inside","later","absent")),old["seats"])
            self.assertEqual(sum(x[k+"Hits"] for k in ("inside","later","absent")),old["hits"])
            self.assertEqual(x["insideHits"],old["signedHits"])
        self.assertEqual(report["ageMinusDue"]["fixedEvent"]["first12"],33)
        self.assertEqual(report["ageMinusDue"]["fixedEvent"]["last12"],2)
        by_month=report["byMonth"].values()
        self.assertEqual(sum(x["orders"] for x in by_month),6781)
        self.assertEqual(sum(x["pool"] for x in by_month),1684)

    def test_separate_windows(self):
        self.assertLess(FIRST_FIT_END + 22*DAY, DEV_START)
        self.assertLess(FIT_END + 22*DAY, TEST_START)
        self.assertEqual((TEST_END-TEST_START).days,23*7)
        self.assertEqual(self.report['model']['overlap'],0)
        with self.assertRaises(ValueError):
            split_before([], FIT_END, FIT_END+21*DAY)

    def test_primary_metric_not_just_model(self):
        self.assertEqual(self.report['primaryK'],24)
        self.assertEqual(self.report['pool']['seats'],6781)
        self.assertEqual(self.report['pool']['hits'],1684)
        self.assertEqual(self.report['flow']['eligible'],6781)
        self.assertEqual(sum(self.report['flow'].values()),39477)
        for rule,count in [('due',227),('age',262),('pressure',232),('ratio',246)]:
            self.assertEqual(self.report['totals'][rule]['seats'],576)
            self.assertEqual(self.report['totals'][rule]['hits'],count)
            self.assertEqual(sum(r[rule] for r in self.report['weekly']),count)

    def test_exposure_funnel(self):
        self.assertEqual([len(x['rows']) for x in self.data['weeks']],
                         [w['eligible'] for w in self.report['weekly']])
        self.assertEqual(sum(min(len(x['rows']),60) for x in self.data['weeks']),1287)
        self.assertEqual(len({r[0] for x in self.data['weeks'] for r in x['rows']}),1247)


class TimeAndGrain(unittest.TestCase):
    def test_exact_currency_and_labels(self):
        self.assertEqual(cents('0.29'),29)
        for value in ('1.459','-1','','NaN','Infinity',None):
            with self.assertRaises(ValueError):
                cents(value)
        self.assertEqual(len(CATEGORY),74)
        self.assertEqual(len(set(CATEGORY.values())),13)
        with self.assertRaises(KeyError):
            CATEGORY['unmapped']

    def test_review_validity_and_tie_breaks(self):
        self.assertFalse(valid_review(answer(T,0),T-2*DAY))
        self.assertFalse(valid_review(answer(T-3*DAY),T-2*DAY))
        self.assertFalse(valid_review(answer(T),T))
        self.assertTrue(valid_review(answer(T+DAY),T-DAY))
        rows = (answer(T,5),answer(T+DAY,4,'b'),answer(T+DAY,2,'a',10),answer(T+DAY,1,'a',5))
        self.assertEqual(latest(rows).score,1)
        self.assertIsNone(latest(()))

    def test_deadline_exclusive_and_ordered_handoff(self):
        o=base()
        self.assertFalse(base(receipt=o.end-SEC).late)
        self.assertTrue(base(receipt=o.end).late)
        self.assertFalse(base(receipt=None).valid_delivery)
        self.assertFalse(base(status='canceled').valid_delivery)
        self.assertEqual(stage(base(carrier=o.limit)), 'on')
        self.assertEqual(stage(base(carrier=o.limit+SEC)), 'over')
        self.assertEqual(stage(base(carrier=o.approval-SEC)), 'invalid')
        self.assertEqual(stage(base(seller=None)), 'multiple')
        self.assertEqual(stage(base(limit=o.end)), 'invalid')

    def test_delay_bins(self):
        self.assertEqual([band(x) for x in (0,1,2,3,5,6,10,11,20,21)], [0,1,1,2,2,3,3,4,4,5])

    def test_week_edges_partition_calendar(self):
        for i in range(7):
            self.assertEqual(shift_at(T+40*HOUR+i*DAY),T)
        self.assertEqual(shift_at(T+16*HOUR),T-7*DAY)
        self.assertEqual(shift_at(T+208*HOUR),T+7*DAY)
        for i in range(365):
            end = T+40*HOUR+i*DAY
            t=shift_at(end)
            self.assertEqual((t.weekday(),t.hour),(0,8))
            self.assertTrue(40<=(end-t)//HOUR<=184)

    def test_visibility_is_inclusive(self):
        self.assertEqual(screen(base(carrier=T),T)[0],'eligible')
        self.assertEqual(screen(base(carrier=T+SEC),T)[0],'noHandoff')
        self.assertEqual(screen(base(receipt=T),T)[0],'received')
        self.assertEqual(screen(base(receipt=T+SEC),T)[0],'eligible')
        self.assertEqual(screen(base(reviews=(answer(T),)),T)[0],'answered')
        self.assertEqual(screen(base(approval=T+SEC),T)[0],'notApproved')

    def test_grain(self):
        self.assertEqual(screen(base(items=7),T)[0],'eligible')
        self.assertEqual(screen(base(seller=None),T)[0],'notSingle')
        self.assertEqual(screen(base(limit=None),T)[0],'invalid')
        self.assertEqual(screen(base(approval=T-1*DAY),T)[0],'invalid')
        self.assertEqual(screen(base(limit=base().end),T)[0],'invalid')
        self.assertEqual(screen(base(carrier=base().limit+SEC),T)[1].delay,1)

    def test_no_future_signal(self):
        # Moving or removing every post-t event and altering final status must
        # leave both the inputs and queue membership unchanged.
        a=base(receipt=T+2*DAY,reviews=(answer(T+HOUR),))
        b=base(receipt=None,reviews=(),status='canceled')
        self.assertEqual(screen(a,T),screen(b,T))
        self.assertNotEqual(outcome(a,T),outcome(b,T))
        self.assertTrue(outcome(a,T).event)
        self.assertFalse(outcome(b,T).event)
        self.assertFalse(hasattr(screen(a,T)[1],'receipt'))

    def test_mature_history_cutoff_prevents_leakage(self):
        t = T
        past = [base(key='p'+str(i),end=t-20*DAY, purchase=t-40*DAY,approval=t-39*DAY,
                     carrier=t-36*DAY,receipt=t-24*DAY,limit=t-30*DAY) for i in range(54)]
        now=base(reviews=(answer(t+8*HOUR),))
        future=dataclasses.replace(now,receipt=None,status='shipped',reviews=())
        trail=base(key='earlier',end=t-5*DAY)
        altered=dataclasses.replace(trail,status='canceled',receipt=None)
        a=prepare(past+[now,trail],t)[-1]
        b=prepare(past+[future,altered],t)[-1]
        self.assertTrue(a.ready)
        self.assertEqual(a.features,b.features)
        self.assertNotEqual(a.results,b.results)
        self.assertEqual(a.features[0].pressure_n,1)
        self.assertEqual(a.features[0].peers,54)
        self.assertEqual(a.features[0].p75,288)

    def test_event_exact_boundaries(self):
        stop=base().end+HORIZON
        make=lambda t: outcome(base(receipt=None,reviews=(answer(t),)), T).event
        self.assertFalse(make(T))
        self.assertTrue(make(T+SEC))
        self.assertTrue(make(stop-SEC))
        self.assertFalse(make(stop))
        simultaneous=base(receipt=T+HOUR,reviews=(answer(T+HOUR),))
        self.assertFalse(outcome(simultaneous,T).event)
        self.assertTrue(outcome(dataclasses.replace(simultaneous,receipt=T+HOUR+SEC),T).event)

    def test_observed_low_not_latest(self):
        row=base(reviews=(answer(T+6*HOUR,1),answer(T+10*HOUR,2),answer(T+DAY,5)))
        self.assertEqual(latest(row.reviews).score,5)
        self.assertEqual(outcome(row,T).answer_after,6)
        self.assertTrue(outcome(row,T).event)
        self.assertFalse(outcome(base(),T).any_review)
        self.assertFalse(outcome(base(receipt=base().end+HORIZON),T).signed_after is not None)

    def test_followup_keeps_original_event_and_window(self):
        end=base().end+HORIZON
        result=[]
        for receipt,group in [(end-SEC,"inside"),(end,"later"),(end+SEC,"later"),(None,"absent")]:
            o=base(receipt=receipt,reviews=(answer(T+DAY),answer(end+SEC)))
            label=outcome(o,T)
            self.assertTrue(label.event)
            self.assertEqual(track(o,label),group)
            result.append(screen(o,T))
        self.assertEqual(len(set(result)),1)

    def test_missing_receipt_is_not_safe(self):
        r=base(receipt=None,status='shipped',reviews=(answer(T+DAY,2),))
        self.assertTrue(outcome(r,T).event)
        self.assertFalse(r.valid_delivery)

    def test_leave_one_seller_out_and_fallback(self):
        a=base()
        self_records=[a]*100
        peer=base(seller='p',receipt=T+HOUR)
        other=base(seller='b',origin='XX',receipt=T+HOUR)
        self.assertEqual(Peers(self_records+[peer]*30).expected(a),(0,0))
        self.assertEqual(Peers(self_records+[other]*31).expected(a),(0,1))
        self.assertEqual(Peers(self_records+[dataclasses.replace(other,dest='ZZ')]*30).expected(a),(0,2))
        with self.assertRaises(ValueError):
            Peers(self_records+[peer]*29).expected(a)

    def test_known_solver_and_resampling(self):
        self.assertAlmostEqual(linear_solve([[2,1],[1,2]],[5,4])[0],2)
        self.assertAlmostEqual(probability(0),.5)
        with self.assertRaises(ValueError):
            fit([], 'pressure')
        self.assertEqual(resample_blocks([1]*24),[24,24])
        with self.assertRaises(ValueError):
            resample_blocks([0]*23)


if __name__=='__main__':
    unittest.main()
