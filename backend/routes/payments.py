from flask import Blueprint, request, jsonify
from datetime import datetime, timedelta
from sqlalchemy import func
from extensions import db
from models import (
    CustomerPayment, VendorPayment, ManufacturerPayment,
    Customer, Vendor, Manufacturer,
    Medicine, Batch,
    Sale, SalePayment, Purchase, SalesReturn, PurchaseReturn,
)
from utils.auth import role_required
from utils.helpers import audit
from flask_jwt_extended import get_jwt_identity

payments_bp = Blueprint("payments", __name__)


# ───────────────────── helpers ─────────────────────
def _normalize_type(raw):
    return "online" if (raw or "").lower() == "online" else "walk_in"


def _norm_filter(raw):
    """Normalise the ?type= query value. Returns 'online', 'walk_in' or ''."""
    v = (raw or "").strip().lower().replace("-", "_").replace(" ", "_")
    if v == "online":
        return "online"
    if v in ("walk_in", "walkin", "offline", "counter", "pos"):
        return "walk_in"
    return ""


def _sale_due(s):
    """Effective due of a sale, calculated from total - paid (does not trust due_amount)."""
    return round(max((s.total or 0) - (s.paid_amount or 0), 0), 2)


# SQL version of the same thing, for filters
_SALE_DUE_SQL = Sale.total - func.coalesce(Sale.paid_amount, 0)


def _apply_customer_type_filter(q, ctype):
    ctype = _norm_filter(ctype)
    if ctype not in ("online", "walk_in"):
        return q
    q = q.join(Customer, CustomerPayment.customer_id == Customer.id)
    if ctype == "online":
        q = q.filter(func.lower(Customer.customer_type) == "online")
    else:
        q = q.filter(func.coalesce(func.lower(Customer.customer_type), "") != "online")
    return q


def _parse_date_range():
    start = end = None
    f, t = request.args.get("from"), request.args.get("to")
    try:
        if f:
            start = datetime.strptime(f, "%Y-%m-%d")
        if t:
            end = datetime.strptime(t, "%Y-%m-%d") + timedelta(days=1)
    except ValueError:
        pass
    return start, end


def _apply_date(q, col, start, end):
    if col is None:
        return q
    if start:
        q = q.filter(col >= start)
    if end:
        q = q.filter(col < end)
    return q


def _first_col(model, names):
    for n in names:
        c = getattr(model, n, None)
        if c is not None:
            return c
    return None


def _first_attr(obj, names):
    for n in names:
        v = getattr(obj, n, None)
        if v is not None:
            return v
    return None


def _as_dt(x):
    if isinstance(x, datetime):
        return x
    if x is not None and hasattr(x, "year"):
        return datetime(x.year, x.month, x.day)
    return datetime.min


def _iso(x):
    return _as_dt(x).isoformat() if x is not None else None


def _status_for(due, paid):
    due = due or 0
    paid = paid or 0
    if due <= 0.01:
        return "paid"
    if paid > 0.01:
        return "partial"
    return "unpaid"


def _sync_sale(sale):
    """Keep due_amount / payment_status in sync after paid_amount changes."""
    sale.due_amount = _sale_due(sale)
    sale.payment_status = _status_for(sale.due_amount, sale.paid_amount)


def _customer_outstanding(cid, start=None, end=None):
    sq = _apply_date(Sale.query.filter_by(customer_id=cid), Sale.sale_date, start, end)
    due = sum(_sale_due(s) for s in sq.all())

    rq = SalesReturn.query.filter_by(customer_id=cid)
    rq = _apply_date(rq, _first_col(SalesReturn, ("return_date", "created_at")), start, end)
    ret = sum(r.total or 0 for r in rq.all())
    return round(max(due - ret, 0), 2)


def _vendor_outstanding(v, start=None, end=None):
    if not start and not end:
        purchases = Purchase.query.filter_by(vendor_id=v.id).all()
        paid = sum(p.amount or 0 for p in VendorPayment.query.filter_by(vendor_id=v.id).all())
        ret = sum(r.total or 0 for r in PurchaseReturn.query.filter_by(vendor_id=v.id).all())
        total = sum(p.total or 0 for p in purchases)
        return round((v.opening_balance or 0) + total - paid - ret, 2)

    pq = _apply_date(Purchase.query.filter_by(vendor_id=v.id), Purchase.invoice_date, start, end)
    due = sum(max((p.due_amount or 0), 0) for p in pq.all())

    rq = PurchaseReturn.query.filter_by(vendor_id=v.id)
    rq = _apply_date(rq, _first_col(PurchaseReturn, ("return_date", "created_at")), start, end)
    ret = sum(r.total or 0 for r in rq.all())
    return round(due - ret, 2)


# ═══════════════════════════════════════════════════════════
#  CUSTOMER LEDGER
# ═══════════════════════════════════════════════════════════
_SP_DATE_FIELDS = ("payment_date", "created_at", "paid_at", "date")
_RET_DATE_FIELDS = ("return_date", "created_at")


def _customer_history_rows(c, norm_type):
    sales = Sale.query.filter_by(customer_id=c.id).all()
    sale_map = {s.id: s for s in sales}

    sp_by_sale = {}
    if sale_map:
        for sp in SalePayment.query.filter(SalePayment.sale_id.in_(list(sale_map))).all():
            sp_by_sale.setdefault(sp.sale_id, []).append(sp)

    events = []
    seq = 0

    def add(dt, order, kind, amount, row=None):
        nonlocal seq
        seq += 1
        events.append({"dt": dt, "order": order, "seq": seq,
                       "kind": kind, "amount": float(amount or 0), "row": row})

    for s in sales:
        add(_as_dt(s.sale_date), 0, "sale", s.total)

    for sid, sps in sp_by_sale.items():
        s = sale_map[sid]
        sp_sum = sum(float(sp.amount or 0) for sp in sps)
        # show invoice payments if the sale was not settled by one single payment
        is_partial_sale = sp_sum < (s.total or 0) - 0.01 or len(sps) > 1
        for sp in sps:
            dt = _as_dt(_first_attr(sp, _SP_DATE_FIELDS) or s.sale_date)
            row = None
            if is_partial_sale:
                row = {
                    "id": f"sp-{sp.id}",
                    "payment_date": dt.isoformat(),
                    "customer_id": c.id,
                    "customer_name": c.name,
                    "customer_type": norm_type,
                    "invoice_no": s.invoice_no,
                    "mode": sp.mode,
                    "amount": round(float(sp.amount or 0), 2),
                    "reference": sp.reference,
                    "notes": None,
                    "source": "invoice",
                    "_dt": dt,
                }
            add(dt, 1, "payment", sp.amount, row)

    for cp in CustomerPayment.query.filter_by(customer_id=c.id).all():
        dt = _as_dt(cp.payment_date)
        sale = sale_map.get(cp.sale_id) if cp.sale_id else None
        add(dt, 1, "payment", cp.amount, {
            "id": f"cp-{cp.id}",
            "payment_date": dt.isoformat(),
            "customer_id": c.id,
            "customer_name": c.name,
            "customer_type": norm_type,
            "invoice_no": sale.invoice_no if sale else None,
            "mode": cp.mode,
            "amount": round(float(cp.amount or 0), 2),
            "reference": cp.reference,
            "notes": cp.notes,
            "source": "ledger",
            "_dt": dt,
        })

    for r in SalesReturn.query.filter_by(customer_id=c.id).all():
        base_sale = sale_map.get(r.sale_id)
        dt = _as_dt(_first_attr(r, _RET_DATE_FIELDS) or (base_sale.sale_date if base_sale else None))
        add(dt, 2, "return", r.total)

    bal = 0.0
    rows = []
    for ev in sorted(events, key=lambda e: (e["dt"], e["order"], e["seq"])):
        if ev["kind"] == "sale":
            bal += ev["amount"]
        else:
            bal -= ev["amount"]
        if ev["row"]:
            row = dict(ev["row"])
            row["balance"] = round(bal, 2)
            rows.append(row)
    return rows


def _history_rows(start=None, end=None, ctype=None, customer_id=None):
    ctype = _norm_filter(ctype)
    cq = Customer.query
    if customer_id:
        cq = cq.filter(Customer.id == customer_id)
    out = []
    for c in cq.all():
        norm = _normalize_type(c.customer_type)
        if ctype in ("online", "walk_in") and norm != ctype:
            continue
        for r in _customer_history_rows(c, norm):
            if start and r["_dt"] < start:
                continue
            if end and r["_dt"] >= end:
                continue
            out.append(r)

    if not customer_id and ctype in ("walk_in", ""):
        for r in _anonymous_history_rows():
            if start and r["_dt"] < start:
                continue
            if end and r["_dt"] >= end:
                continue
            out.append(r)
    return out


def _invoice_detail(s):
    pays = []
    for sp in SalePayment.query.filter_by(sale_id=s.id).order_by(SalePayment.id.asc()).all():
        pays.append({
            "date": _iso(_first_attr(sp, _SP_DATE_FIELDS) or s.sale_date),
            "mode": sp.mode,
            "amount": round(float(sp.amount or 0), 2),
            "reference": sp.reference,
            "source": "invoice",
        })
    for cp in CustomerPayment.query.filter_by(sale_id=s.id).order_by(CustomerPayment.id.asc()).all():
        pays.append({
            "date": _iso(cp.payment_date),
            "mode": cp.mode,
            "amount": round(float(cp.amount or 0), 2),
            "reference": cp.reference,
            "source": "ledger",
        })
    listed = sum(p["amount"] for p in pays)
    other = round((s.paid_amount or 0) - listed, 2)
    due = _sale_due(s)
    return {
        "sale_id": s.id,
        "invoice_no": s.invoice_no,
        "sale_date": _iso(s.sale_date),
        "total": round(s.total or 0, 2),
        "paid": round(s.paid_amount or 0, 2),
        "due": due,
        "payment_status": _status_for(due, s.paid_amount),
        "payments": pays,
        "other_paid": other if other > 0.01 else 0,
    }


def _customer_invoice_details(cid, start=None, end=None):
    sq = Sale.query.filter_by(customer_id=cid).filter(_SALE_DUE_SQL > 0.01)
    sq = _apply_date(sq, Sale.sale_date, start, end).order_by(Sale.sale_date.asc())
    return [_invoice_detail(s) for s in sq.all()]


def _anonymous_outstanding_sales(start=None, end=None):
    q = Sale.query.filter(Sale.customer_id.is_(None)).filter(_SALE_DUE_SQL > 0.01)
    q = _apply_date(q, Sale.sale_date, start, end)
    return q.order_by(Sale.sale_date.asc()).all()


def _anonymous_history_rows():
    rows = []
    for s in Sale.query.filter(Sale.customer_id.is_(None)).all():
        sps = SalePayment.query.filter_by(sale_id=s.id).order_by(SalePayment.id.asc()).all()
        sp_sum = sum(float(sp.amount or 0) for sp in sps)
        if sp_sum >= (s.total or 0) - 0.01 and len(sps) <= 1:
            continue
        running = float(s.total or 0)
        for sp in sps:
            running -= float(sp.amount or 0)
            dt = _as_dt(_first_attr(sp, _SP_DATE_FIELDS) or s.sale_date)
            rows.append({
                "id": f"sp-{sp.id}",
                "payment_date": dt.isoformat(),
                "customer_id": None,
                "customer_name": "Walk-in Customer",
                "customer_type": "walk_in",
                "invoice_no": s.invoice_no,
                "mode": sp.mode,
                "amount": round(float(sp.amount or 0), 2),
                "reference": sp.reference,
                "notes": None,
                "source": "invoice",
                "balance": round(running, 2),
                "_dt": dt,
            })
    return rows


# ──────────────────── Customer payments ────────────────────
@payments_bp.get("/customer")
@role_required()
def list_customer_payments():
    cid = request.args.get("customer_id")
    start, end = _parse_date_range()
    rows = _history_rows(
        start, end,
        ctype=request.args.get("type"),
        customer_id=int(cid) if cid else None,
    )
    rows.sort(key=lambda r: r["_dt"], reverse=True)
    rows = rows[:500]
    for r in rows:
        r.pop("_dt", None)
    return jsonify(rows)


def _create_anonymous_sale_payment(d, amt):
    """Payment against a walk-in invoice that has no customer record."""
    sale = Sale.query.get(d.get("sale_id"))
    if not sale or sale.customer_id is not None:
        return jsonify({"message": "Invalid walk-in invoice"}), 400
    sale_due = _sale_due(sale)
    if sale_due <= 0.005:
        return jsonify({"message": "Nothing due on this invoice"}), 400
    amt = round(min(amt, sale_due), 2)

    now = datetime.utcnow()
    kwargs = dict(sale_id=sale.id, amount=amt, mode=d.get("mode", "cash"),
                  reference=d.get("reference"))
    for f in _SP_DATE_FIELDS:
        if hasattr(SalePayment, f):
            kwargs[f] = now
            break
    sp = SalePayment(**kwargs)
    db.session.add(sp)

    sale.paid_amount = round((sale.paid_amount or 0) + amt, 2)
    _sync_sale(sale)

    audit("payment", "sale_payments", None, None,
          {"amount": amt, "customer": "Walk-in", "invoice": sale.invoice_no})
    db.session.commit()
    return jsonify({
        "id": f"sp-{sp.id}",
        "sale_id": sale.id,
        "invoice_no": sale.invoice_no,
        "amount": amt,
        "mode": kwargs["mode"],
        "reference": sp.reference,
        "payment_date": now.isoformat(),
        "customer_id": None,
        "customer_name": "Walk-in Customer",
        "customer_type": "walk_in",
        "due": sale.due_amount,
        "payment_status": sale.payment_status,
    }), 201


@payments_bp.post("/customer")
@role_required("super_admin", "admin", "accountant", "cashier", "manager")
def create_customer_payment():
    d = request.get_json() or {}
    try:
        amt = float(d.get("amount") or 0)
    except (TypeError, ValueError):
        amt = 0
    if amt <= 0:
        return jsonify({"message": "Invalid amount"}), 400

    customer = Customer.query.get(d.get("customer_id")) if d.get("customer_id") else None

    # walk-in invoice without any customer record
    if not customer:
        if d.get("sale_id"):
            return _create_anonymous_sale_payment(d, amt)
        return jsonify({"message": "Invalid customer"}), 400

    if d.get("sale_id"):
        sale = Sale.query.get(d["sale_id"])
        if not sale or sale.customer_id != customer.id:
            return jsonify({"message": "Invalid sale for this customer"}), 400
        sale_due = _sale_due(sale)
        if sale_due <= 0.005:
            return jsonify({"message": "Nothing due on this invoice"}), 400
        amt = round(min(amt, sale_due), 2)

    payment = CustomerPayment(
        customer_id=customer.id,
        sale_id=d.get("sale_id"),
        amount=amt,
        mode=d.get("mode", "cash"),
        payment_date=datetime.utcnow(),
        reference=d.get("reference"),
        notes=d.get("notes"),
        user_id=int(get_jwt_identity()),
    )
    db.session.add(payment)

    if d.get("sale_id"):
        sale = Sale.query.get(d["sale_id"])
        sale.paid_amount = round((sale.paid_amount or 0) + amt, 2)
        _sync_sale(sale)
    else:
        remaining = amt
        unpaid = (Sale.query.filter_by(customer_id=customer.id)
                  .filter(_SALE_DUE_SQL > 0.01)
                  .order_by(Sale.sale_date.asc()).all())
        for s in unpaid:
            if remaining <= 0:
                break
            apply = min(remaining, _sale_due(s))
            if apply <= 0:
                continue
            s.paid_amount = round((s.paid_amount or 0) + apply, 2)
            _sync_sale(s)
            remaining -= apply

    audit("payment", "customer_payments", None, None, {"amount": amt, "customer": customer.name})
    db.session.commit()
    return jsonify(payment.to_dict()), 201


@payments_bp.get("/customer/summary")
@role_required()
def customer_payments_summary():
    start, end = _parse_date_range()

    walk_in_paid = online_paid = 0.0
    walk_in_pay_count = online_pay_count = 0
    for r in _history_rows(start, end):
        if r["customer_type"] == "online":
            online_paid += r["amount"] or 0
            online_pay_count += 1
        else:
            walk_in_paid += r["amount"] or 0
            walk_in_pay_count += 1

    walk_in_out = online_out = 0.0
    walk_in_out_count = online_out_count = 0
    for c in Customer.query.all():
        bal = _customer_outstanding(c.id, start, end)
        if bal <= 0.01:
            continue
        if _normalize_type(c.customer_type) == "online":
            online_out += bal
            online_out_count += 1
        else:
            walk_in_out += bal
            walk_in_out_count += 1

    for s in _anonymous_outstanding_sales(start, end):
        walk_in_out += _sale_due(s)
        walk_in_out_count += 1

    return jsonify({
        "walk_in": {
            "payments_received": round(walk_in_paid, 2),
            "payment_count": walk_in_pay_count,
            "outstanding": round(walk_in_out, 2),
            "outstanding_customers": walk_in_out_count,
        },
        "online": {
            "payments_received": round(online_paid, 2),
            "payment_count": online_pay_count,
            "outstanding": round(online_out, 2),
            "outstanding_customers": online_out_count,
        },
    })


# ──────────────────── Vendor payments ────────────────────
@payments_bp.get("/vendor")
@role_required()
def list_vendor_payments():
    q = VendorPayment.query
    if request.args.get("vendor_id"):
        q = q.filter(VendorPayment.vendor_id == int(request.args["vendor_id"]))
    start, end = _parse_date_range()
    q = _apply_date(q, VendorPayment.payment_date, start, end)
    return jsonify([p.to_dict() for p in q.order_by(VendorPayment.id.desc()).limit(500).all()])


@payments_bp.post("/vendor")
@role_required("super_admin", "admin", "accountant", "manager")
def create_vendor_payment():
    d = request.get_json() or {}
    vendor = Vendor.query.get(d.get("vendor_id"))
    if not vendor:
        return jsonify({"message": "Invalid vendor"}), 400
    try:
        amt = float(d.get("amount") or 0)
    except (TypeError, ValueError):
        amt = 0
    if amt <= 0:
        return jsonify({"message": "Invalid amount"}), 400

    if d.get("purchase_id"):
        p = Purchase.query.get(d["purchase_id"])
        if p and p.vendor_id == vendor.id:
            amt = round(min(amt, max(p.due_amount or 0, 0)), 2)
            if amt <= 0:
                return jsonify({"message": "Nothing due on this purchase"}), 400

    payment = VendorPayment(
        vendor_id=vendor.id, purchase_id=d.get("purchase_id"),
        amount=amt, mode=d.get("mode", "cash"),
        payment_date=datetime.utcnow(),
        reference=d.get("reference"), notes=d.get("notes"),
        user_id=int(get_jwt_identity()),
    )
    db.session.add(payment)

    if d.get("purchase_id"):
        p = Purchase.query.get(d["purchase_id"])
        if p:
            p.paid_amount = round((p.paid_amount or 0) + amt, 2)
            p.due_amount = round(max((p.total or 0) - p.paid_amount, 0.0), 2)
            p.status = "paid" if p.due_amount <= 0.01 else "partial"
    else:
        remaining = amt
        unpaid = (Purchase.query.filter_by(vendor_id=vendor.id)
                  .filter(Purchase.due_amount > 0)
                  .order_by(Purchase.invoice_date.asc()).all())
        for p in unpaid:
            if remaining <= 0:
                break
            apply = min(remaining, max(p.due_amount or 0, 0))
            if apply <= 0:
                continue
            p.paid_amount = round((p.paid_amount or 0) + apply, 2)
            p.due_amount = round(max((p.total or 0) - p.paid_amount, 0.0), 2)
            p.status = "paid" if p.due_amount <= 0.01 else "partial"
            remaining -= apply

    audit("payment", "vendor_payments", None, None, {"amount": amt, "vendor": vendor.name})
    db.session.commit()
    return jsonify(payment.to_dict()), 201


# ═══════════════════════════════════════════════════════════
#  DISTRIBUTOR (MANUFACTURER) LEDGER
# ═══════════════════════════════════════════════════════════
_BATCH_DATE_COL = _first_col(
    Batch, ("created_at", "received_date", "purchase_date", "added_on", "date")
)


def _manufacturer_total(mid, start=None, end=None):
    q = (
        db.session.query(
            func.coalesce(func.sum(Batch.initial_qty * Batch.cost_price), 0)
        )
        .join(Medicine, Batch.medicine_id == Medicine.id)
        .filter(Medicine.manufacturer_id == mid)
    )
    q = _apply_date(q, _BATCH_DATE_COL, start, end)
    return float(q.scalar() or 0)


def _manufacturer_paid(mid, start=None, end=None):
    q = (
        db.session.query(func.coalesce(func.sum(ManufacturerPayment.amount), 0))
        .filter(ManufacturerPayment.manufacturer_id == mid)
    )
    q = _apply_date(q, ManufacturerPayment.payment_date, start, end)
    return float(q.scalar() or 0)


def _payment_dict(p):
    d = p.to_dict()
    d["distributor_id"] = d.get("manufacturer_id")
    d["distributor_name"] = d.get("manufacturer_name")
    return d


def _resolve_mfr_id(d):
    return d.get("distributor_id") or d.get("manufacturer_id")


@payments_bp.get("/manufacturer")
@payments_bp.get("/distributor")
@role_required()
def list_distributor_payments():
    q = ManufacturerPayment.query
    mid = request.args.get("distributor_id") or request.args.get("manufacturer_id")
    if mid:
        q = q.filter(ManufacturerPayment.manufacturer_id == int(mid))
    start, end = _parse_date_range()
    q = _apply_date(q, ManufacturerPayment.payment_date, start, end)
    rows = q.order_by(ManufacturerPayment.id.desc()).limit(500).all()
    return jsonify([_payment_dict(p) for p in rows])


@payments_bp.post("/manufacturer")
@payments_bp.post("/distributor")
@role_required("super_admin", "admin", "accountant", "manager")
def create_distributor_payment():
    d = request.get_json() or {}
    mfr = Manufacturer.query.get(_resolve_mfr_id(d))
    if not mfr:
        return jsonify({"message": "Invalid distributor"}), 400
    try:
        amt = float(d.get("amount") or 0)
    except (TypeError, ValueError):
        amt = 0
    if amt <= 0:
        return jsonify({"message": "Invalid amount"}), 400

    payment = ManufacturerPayment(
        manufacturer_id=mfr.id,
        amount=amt,
        mode=d.get("mode", "cash"),
        payment_date=datetime.utcnow(),
        reference=d.get("reference"),
        notes=d.get("notes"),
        user_id=int(get_jwt_identity()),
    )
    db.session.add(payment)
    audit("payment", "manufacturer_payments", None, None,
          {"amount": amt, "manufacturer": mfr.name})
    db.session.commit()
    return jsonify(_payment_dict(payment)), 201


# ──────────────────── Outstanding lists ────────────────────
@payments_bp.get("/outstanding/customers")
@role_required()
def outstanding_customers():
    ctype = _norm_filter(request.args.get("type"))
    start, end = _parse_date_range()

    cq = db.session.query(Sale.customer_id).filter(_SALE_DUE_SQL > 0.01)
    cq = _apply_date(cq, Sale.sale_date, start, end)

    out = []
    for (cid,) in cq.distinct().all():
        if cid is None:
            continue
        c = Customer.query.get(cid)
        if not c:
            continue

        norm = _normalize_type(c.customer_type)
        if ctype in ("online", "walk_in") and norm != ctype:
            continue

        outstanding = _customer_outstanding(cid, start, end)
        if outstanding <= 0.01:
            continue

        invoices = _customer_invoice_details(cid, start, end)
        billed = round(sum(i["total"] for i in invoices), 2)
        paid = round(sum(i["paid"] for i in invoices), 2)
        due_sum = round(sum(i["due"] for i in invoices), 2)

        out.append({
            "row_key": f"c-{cid}",
            "customer_id": cid,
            "sale_id": None,
            "name": c.name,
            "phone": c.phone,
            "customer_type": norm,
            "outstanding": outstanding,
            "credit_limit": c.credit_limit or 0,
            "invoice_count": len(invoices),
            "billed": billed,
            "paid_amount": paid,
            "returns_amount": max(0, round(due_sum - outstanding, 2)),
            "payment_status": "partial" if paid > 0.01 else "unpaid",
            "invoices": invoices,
        })

    # Walk-in invoices with no customer record (POS billing)
    if ctype in ("", "walk_in"):
        for s in _anonymous_outstanding_sales(start, end):
            inv = _invoice_detail(s)
            out.append({
                "row_key": f"s-{s.id}",
                "customer_id": None,
                "sale_id": s.id,
                "name": f"Walk-in Customer ({s.invoice_no})",
                "phone": None,
                "customer_type": "walk_in",
                "outstanding": _sale_due(s),
                "credit_limit": 0,
                "invoice_count": 1,
                "billed": inv["total"],
                "paid_amount": inv["paid"],
                "returns_amount": 0,
                "payment_status": _status_for(_sale_due(s), s.paid_amount),
                "invoices": [inv],
            })
    return jsonify(sorted(out, key=lambda x: -x["outstanding"]))


@payments_bp.get("/outstanding/vendors")
@role_required()
def outstanding_vendors():
    start, end = _parse_date_range()
    out = []
    for v in Vendor.query.all():
        due = _vendor_outstanding(v, start, end)
        if due > 0.01:
            out.append({"vendor_id": v.id, "name": v.name, "phone": v.phone,
                        "outstanding": due})
    return jsonify(sorted(out, key=lambda x: -x["outstanding"]))


@payments_bp.get("/outstanding/manufacturers")
@payments_bp.get("/outstanding/distributors")
@role_required()
def outstanding_distributors():
    start, end = _parse_date_range()
    out = []
    for m in Manufacturer.query.all():
        total = _manufacturer_total(m.id, start, end)
        paid = _manufacturer_paid(m.id, start, end)
        balance = round(total - paid, 2)
        med_count = len(m.medicines)

        if total == 0 and paid == 0 and med_count == 0:
            continue

        status = "paid" if balance <= 0.01 else ("partial" if paid > 0 else "unpaid")

        out.append({
            "distributor_id": m.id,
            "manufacturer_id": m.id,
            "name": m.name,
            "phone": m.phone,
            "total_amount": round(total, 2),
            "paid_amount": round(paid, 2),
            "outstanding": max(balance, 0),
            "status": status,
            "medicine_count": med_count,
        })
    return jsonify(sorted(out, key=lambda x: -x["outstanding"]))


@payments_bp.get("/manufacturers/<int:mid>/summary")
@payments_bp.get("/distributors/<int:mid>/summary")
@role_required()
def distributor_summary(mid):
    m = Manufacturer.query.get_or_404(mid)

    medicines = []
    total = 0.0
    for med in m.medicines:
        med_total = sum(
            (b.initial_qty or 0) * (b.cost_price or 0)
            for b in med.batches
        )
        total += med_total

        # ── Cost / unit ──────────────────────────────
        # Prefer Medicine.cost_price (same value shown on the Medicines page).
        # Fall back to weighted-average batch cost so old records with
        # cost_price = 0 still show something meaningful.
        cost_unit = float(med.cost_price or 0)
        if cost_unit <= 0:
            bq = sum((b.initial_qty or 0) for b in med.batches)
            bc = sum((b.initial_qty or 0) * (b.cost_price or 0) for b in med.batches)
            if bq > 0:
                cost_unit = round(bc / bq, 2)

        medicines.append({
            "id": med.id,
            "name": med.name,
            "sku": med.sku,
            "stock": med.stock(),
            "cost_price": med.cost_price or 0,
            "cost_unit": cost_unit,          # 👈 new explicit field
            "selling_price": med.selling_price or 0,
            "total_cost": round(med_total, 2),
        })

    payments = (ManufacturerPayment.query
                .filter_by(manufacturer_id=mid)
                .order_by(ManufacturerPayment.id.desc()).all())
    paid = sum(p.amount or 0 for p in payments)

    info = m.to_dict()
    return jsonify({
        "distributor": info,
        "manufacturer": info,
        "medicines": medicines,
        "payments": [_payment_dict(p) for p in payments],
        "total_amount": round(total, 2),
        "paid_amount": round(paid, 2),
        "balance": round(max(total - paid, 0), 2),
    })