import { useEffect, useState } from "react";
import api, { money } from "../api/client";
import { Card, Table, Badge, Button, Modal, Input, Select, Field, Stat } from "../components/ui";

/* ─────────── Expiry bucket labels ─────────── */
const EXPIRY_LABELS = {
  "expired": "Expired",
  "0_30":    "0 – 1 Month",
  "31_60":   "1 – 2 Months",
  "61_90":   "2 – 3 Months",
  "91_180":  "3 – 6 Months",
  "181_365": "6 – 12 Months",
  "365_plus":"1+ Year",
  "0-30": "0 – 1 Month",
  "31-60": "1 – 2 Months",
  "61-90": "2 – 3 Months",
  "91-180": "3 – 6 Months",
  "181-365": "6 – 12 Months",
  "365+": "1+ Year",
};

function expiryLabel(key) {
  if (!key) return "—";
  const k = String(key).toLowerCase().replace(/\s/g, "");
  return EXPIRY_LABELS[k] || EXPIRY_LABELS[key] || key.replace(/_/g, " – ");
}

function expiryTone(key) {
  const k = String(key || "").toLowerCase();
  if (k === "expired") return "red";
  if (k === "0_30" || k === "0-30") return "amber";
  if (k === "31_60" || k === "31-60") return "amber";
  if (k === "61_90" || k === "61-90") return "slate";
  return "green";
}

const prettyDate = (s) => {
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
  });
};

const DATE_FIELDS = [
  { value: "exp_date", label: "Expiry Date" },
  { value: "created_at", label: "Date Added" },
];

export default function Inventory() {
  const [tab, setTab] = useState("stock");
  const [stock, setStock] = useState([]);
  const [batches, setBatches] = useState([]);
  const [expiry, setExpiry] = useState(null);
  const [low, setLow] = useState([]);
  const [valuation, setValuation] = useState(null);
  const [q, setQ] = useState("");

  const [dateField, setDateField] = useState("exp_date");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [adjust, setAdjust] = useState(null);
  const [adjQty, setAdjQty] = useState(0);
  const [adjReason, setAdjReason] = useState("count_error");
  const [adjNotes, setAdjNotes] = useState("");

  const dateActive = !!(dateFrom || dateTo);

  const loadAll = async () => {
    const dateParams = {
      date_field: dateActive ? dateField : undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    };

    try {
      const [s, e, l, v, b] = await Promise.all([
        api.get("/inventory/stock", { params: { q, ...dateParams } }),
        api.get("/inventory/expiry", { params: dateParams }),
        api.get("/inventory/low-stock"),
        api.get("/inventory/valuation", { params: dateParams }),
        api.get("/inventory/batches", { params: dateParams }),
      ]);
      setStock(s.data);
      setExpiry(e.data);
      setLow(l.data);
      setValuation(v.data);
      setBatches(b.data);
    } catch (err) {
      console.error("Load inventory failed:", err.response?.data || err.message);
    }
  };

  useEffect(() => { loadAll(); /* eslint-disable-next-line */ }, [q, dateField, dateFrom, dateTo]);

  const doAdjust = async () => {
    await api.post("/inventory/adjust", {
      batch_id: adjust.id,
      qty_change: Number(adjQty),
      reason: adjReason,
      notes: adjNotes,
    });
    setAdjust(null);
    setAdjQty(0);
    setAdjNotes("");
    loadAll();
  };

  const clearDates = () => { setDateFrom(""); setDateTo(""); };

  const tabs = [
    { key: "stock", label: "Stock" },
    { key: "batches", label: "Batches" },
    { key: "expiry", label: "Expiry" },
    { key: "low", label: "Low Stock" },
  ];

  const EXPIRY_ORDER = [
    "expired", "0_30", "31_60", "61_90", "91_180", "181_365", "365_plus",
    "expired", "0-30", "31-60", "61-90", "91-180", "181-365", "365+",
  ];

  const sortedExpiryEntries = (expiry && expiry.summary)
    ? Object.entries(expiry.summary).sort((a, b) => {
        const ai = EXPIRY_ORDER.indexOf(a[0]);
        const bi = EXPIRY_ORDER.indexOf(b[0]);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      })
    : [];

  const fieldLabel = DATE_FIELDS.find((f) => f.value === dateField)?.label;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-5">Inventory</h1>

      {valuation && (
        /* 🆕 CHANGED grid-cols to 5 and added Selling Price Card */
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
          <Stat label="Stock Value (Cost)" value={money(valuation.cost_value)} tone="slate" />
          <Stat label="Stock Value (MRP)" value={money(valuation.mrp_value)} tone="blue" />
          {/* NEW CARD BELOW */}
          <Stat label="Selling Price" value={money(valuation.selling_value)} tone="amber" />
          <Stat label="Potential Margin" value={money(valuation.potential_margin)} tone="green" />
          <Stat label="Active Batches" value={valuation.batches} tone="violet" />
        </div>
      )}

      <div className="flex gap-2 mb-4">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium ${
                    tab === t.key ? "bg-emerald-600 text-white" : "bg-white border text-slate-600"
                  }`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab !== "low" && (
        <Card className="mb-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[150px]">
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
                Filter by
              </label>
              <Select value={dateField} onChange={(e) => setDateField(e.target.value)}>
                {DATE_FIELDS.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
                From
              </label>
              <Input type="date" value={dateFrom} max={dateTo || undefined}
                     onChange={(e) => setDateFrom(e.target.value)} />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
                To
              </label>
              <Input type="date" value={dateTo} min={dateFrom || undefined}
                     onChange={(e) => setDateTo(e.target.value)} />
            </div>

            {dateActive && (
              <button type="button" onClick={clearDates}
                      className="text-xs font-semibold text-slate-500 hover:text-red-600 pb-2">
                ✕ Clear dates
              </button>
            )}
          </div>

          {dateActive && (
            <p className="text-xs text-emerald-700 mt-3">
              Showing batches by <b>{fieldLabel}</b>
              {dateFrom && <> from <b>{prettyDate(dateFrom)}</b></>}
              {dateTo && <> to <b>{prettyDate(dateTo)}</b></>}
              . Stock value cards above reflect this range.
            </p>
          )}
        </Card>
      )}

      {tab === "stock" && (
        <Card>
          <Input placeholder="Search medicine..." value={q} onChange={(e) => setQ(e.target.value)}
                 className="max-w-sm mb-3" />
          <Table
            rows={stock}
            columns={[
              { key: "name", label: "Medicine" },
              { key: "category_name", label: "Category" },
              { key: "pack", label: "Pack", render: (r) =>
                `${r.units_per_strip} ${r.base_unit}/strip × ${r.strips_per_box}/box` },
              { key: "stock", label: "Total Stock", render: (r) => (
                <Badge tone={r.low_stock ? "red" : "green"}>
                  {r.stock} {r.base_unit}{r.stock === 1 ? "" : "s"}
                </Badge>
              )},
              ...(dateActive ? [{
                key: "filtered_qty", label: "In Date Range", render: (r) => (
                  <Badge tone="blue">
                    {r.filtered_qty} {r.base_unit}{r.filtered_qty === 1 ? "" : "s"}
                  </Badge>
                ),
              }] : []),
              { key: "reorder_level", label: "Reorder Lvl" },
              { key: "stock_value", label: "Stock Value", render: (r) => money(r.stock_value) },
              { key: "batches", label: "Batches", render: (r) => r.batches.length },
            ]}
          />
        </Card>
      )}

      {tab === "batches" && (
        <Card>
          <Table
            rows={batches}
            columns={[
              { key: "medicine_name", label: "Medicine" },
              { key: "batch_no", label: "Batch" },
              { key: "created_at", label: "Added On", render: (r) =>
                r.created_at ? prettyDate(r.created_at.slice(0, 10)) : "—" },
              { key: "exp_date", label: "Expiry", render: (r) => {
                const d = r.exp_date
                  ? Math.ceil((new Date(r.exp_date) - new Date()) / 86400000)
                  : null;
                return (
                  <span>
                    {r.exp_date}{" "}
                    {d != null && (
                      <Badge tone={d < 0 ? "red" : d < 90 ? "amber" : "green"}>
                        {d < 0 ? "expired" : `${d}d`}
                      </Badge>
                    )}
                  </span>
                );
              }},
              { key: "qty", label: "Qty" },
              { key: "cost_price", label: "Cost", render: (r) => money(r.cost_price) },
              { key: "mrp", label: "MRP", render: (r) => money(r.mrp) },
              { key: "value", label: "Value", render: (r) => money(r.value) },
              { key: "_a", label: "", render: (r) => (
                <button onClick={() => setAdjust(r)}
                        className="text-blue-600 text-xs font-semibold">
                  Adjust
                </button>
              )},
            ]}
          />
        </Card>
      )}

      {tab === "expiry" && expiry && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
            {sortedExpiryEntries.map(([k, v]) => (
              <Stat
                key={k}
                label={expiryLabel(k)}
                value={v}
                tone={expiryTone(k)}
              />
            ))}
          </div>

          {Object.entries(expiry.buckets).map(([key, list]) =>
            list.length > 0 && (
              <Card key={key}
                    title={`${expiryLabel(key)} — ${list.length} batch${list.length === 1 ? "" : "es"}`}>
                <Table
                  rows={list}
                  columns={[
                    { key: "medicine_name", label: "Medicine" },
                    { key: "batch_no", label: "Batch" },
                    { key: "exp_date", label: "Expiry" },
                    { key: "days_left", label: "Days Left", render: (r) => (
                      <Badge tone={r.days_left < 0 ? "red"
                        : r.days_left < 30 ? "amber" : "green"}>
                        {r.days_left}
                      </Badge>
                    )},
                    { key: "qty", label: "Qty" },
                    { key: "value", label: "Value", render: (r) => money(r.value) },
                  ]}
                />
              </Card>
            )
          )}

          {dateActive && Object.values(expiry.buckets).every((l) => l.length === 0) && (
            <Card>
              <p className="text-sm text-slate-500">
                No batches found in the selected date range.
              </p>
            </Card>
          )}
        </div>
      )}

      {tab === "low" && (
        <Card>
          <Table
            rows={low}
            columns={[
              { key: "name", label: "Medicine" },
              { key: "stock", label: "Current Stock" },
              { key: "reorder_level", label: "Reorder Level" },
              { key: "suggested_order", label: "Suggested Order" },
            ]}
          />
        </Card>
      )}

      <Modal open={!!adjust} onClose={() => setAdjust(null)} title="Stock Adjustment">
        {adjust && (
          <div className="space-y-4">
            <p className="text-sm">
              <b>{adjust.medicine_name}</b> · Batch {adjust.batch_no} · Current Qty: {adjust.qty}
            </p>
            <Field label="Quantity Change (+/-)">
              <Input type="number" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} />
            </Field>
            <Field label="Reason">
              <Select value={adjReason} onChange={(e) => setAdjReason(e.target.value)}>
                {["damaged", "lost", "expired", "theft", "count_error", "opening"].map((r) =>
                  <option key={r}>{r}</option>)}
              </Select>
            </Field>
            <Field label="Notes">
              <Input value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setAdjust(null)}>Cancel</Button>
              <Button onClick={doAdjust}>Apply Adjustment</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}