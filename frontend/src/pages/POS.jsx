import { useEffect, useMemo, useRef, useState } from "react";
import api, { money } from "../api/client";
import { Card, Button, Input, Select, Field, Modal } from "../components/ui";

/* ─────────── Amount in words ─────────── */
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven",
  "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen",
  "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty",
  "Seventy", "Eighty", "Ninety"];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
}
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return (h ? ONES[h] + " Hundred" + (r ? " " : "") : "") + (r ? twoDigits(r) : "");
}
function numberToWords(num) {
  num = Math.floor(Number(num) || 0);
  if (num === 0) return "Zero";
  const crore = Math.floor(num / 10000000);
  const lakh = Math.floor((num % 10000000) / 100000);
  const thousand = Math.floor((num % 100000) / 1000);
  const hundred = num % 1000;
  const parts = [];
  if (crore) parts.push(threeDigits(crore) + " Crore");
  if (lakh) parts.push(threeDigits(lakh) + " Lakh");
  if (thousand) parts.push(threeDigits(thousand) + " Thousand");
  if (hundred) parts.push(threeDigits(hundred));
  return parts.join(" ");
}

/* ─────────── Payment method label helper ─────────── */
function paymentModeLabel(mode) {
  const m = String(mode || "").toLowerCase();
  switch (m) {
    case "cash": return "Cash";
    case "phonepe": return "PhonePe";
    case "gpay": return "Google Pay";
    case "paytm": return "Paytm";
    case "amazonpay": return "Amazon Pay";
    case "bhim": return "BHIM UPI";
    case "card": return "Card";
    case "netbanking": return "Net Banking";
    case "upi": return "UPI";
    default: return mode ? m.charAt(0).toUpperCase() + m.slice(1) : "—";
  }
}

/* ─────────── Clean reference (strip "Last4:xxxx") ─────────── */
function cleanReference(ref) {
  if (!ref) return "";
  return ref
    .split("|")
    .map((s) => s.trim())
    .filter((s) => s && !s.toLowerCase().startsWith("last4:"))
    .join(" | ");
}

/* ─────────── Customer type helper ─────────── */
// "retail" / empty (old rows) count as walk-in
const normType = (t) =>
  String(t || "").toLowerCase().replace(/[\s-]/g, "_") === "online" ? "online" : "walk_in";

/* ─────────── GST helper ─────────── */
// Selling price (before GST) + GST% of selling price
const withGst = (price, gst) =>
  Math.round((Number(price) || 0) * (1 + (Number(gst) || 0) / 100) * 100) / 100;

/* ─────────── Searchable customer dropdown (only the chosen type) ─────────── */
function CustomerPicker({ type, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState([]);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef(null);

  // reload the customer list every time the dropdown opens (so new customers show up)
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api.get("/customers", { params: { type } })
      .then((r) => setAll(Array.isArray(r.data) ? r.data : []))
      .catch(() => setAll([]))
      .finally(() => setLoading(false));
  }, [open, type]);

  // close when clicking outside
  useEffect(() => {
    const h = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // type filter + case-insensitive search on name / phone
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return all.filter((c) =>
      normType(c.customer_type) === type &&
      (!ql ||
        (c.name || "").toLowerCase().includes(ql) ||
        (c.phone || "").toLowerCase().includes(ql))
    );
  }, [all, type, q]);

  const pick = (c) => { onChange(c); setOpen(false); setQ(""); };

  return (
    <div className="relative" ref={boxRef}>
      <button type="button" onClick={() => setOpen((o) => !o)}
              className="input w-full flex items-center justify-between text-left">
        <span className={`truncate ${value ? "text-slate-800" : "text-slate-400"}`}>
          {value
            ? `${value.name}${value.phone ? " · " + value.phone : ""}`
            : type === "online" ? "Select online customer" : "Walk-in Customer (no details)"}
        </span>
        <span className="text-slate-400 text-xs ml-2">▾</span>
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full bg-white border rounded-lg shadow-lg">
          <div className="p-2 border-b">
            <input autoFocus className="input w-full" placeholder="Search name or phone..."
                   value={q} onChange={(e) => setQ(e.target.value)} />
          </div>

          <div className="max-h-60 overflow-y-auto divide-y">
            {type === "walk_in" && (
              <button type="button" onClick={() => pick(null)}
                      className="w-full text-left px-3 py-2 text-sm text-slate-500 hover:bg-emerald-50">
                Walk-in Customer (no details)
              </button>
            )}

            {loading && <p className="px-3 py-3 text-sm text-slate-400">Loading…</p>}

            {!loading && list.length === 0 && (
              <p className="px-3 py-3 text-sm text-slate-400">
                No {type === "online" ? "online" : "walk-in"} customers found
              </p>
            )}

            {list.map((c) => (
              <button key={c.id} type="button" onClick={() => pick(c)}
                      className={`w-full text-left px-3 py-2 text-sm hover:bg-emerald-50 ${
                        value?.id === c.id ? "bg-emerald-50" : ""}`}>
                <div className="font-semibold text-slate-800">{c.name}</div>
                <div className="text-xs text-slate-500">
                  {c.phone || "No phone"}{c.address ? ` · ${c.address.slice(0, 40)}` : ""}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────── Main POS component ─────────── */
export default function POS() {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState([]);
  const [cart, setCart] = useState([]);
  const [saleType, setSaleType] = useState("walk_in");   // "walk_in" | "online"
  const [customer, setCustomer] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState("");
  const [globalDiscount, setGlobalDiscount] = useState(0);

  const [useCash, setUseCash] = useState(true);
  const [useOnline, setUseOnline] = useState(false);
  const [cash, setCash] = useState("");

  const [onlineMethod, setOnlineMethod] = useState("phonepe");
  const [online, setOnline] = useState("");
  const [onlineRef, setOnlineRef] = useState("");
  const [onlineLast4, setOnlineLast4] = useState("");

  const [successInvoice, setSuccessInvoice] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (search.trim().length >= 1) {
        api.get("/medicines/search/pos", { params: { q: search } })
           .then((r) => setResults(r.data))
           .catch(() => setResults([]));
      } else setResults([]);
    }, 200);
    return () => clearTimeout(t);
  }, [search]);

  const addToCart = (med) => {
    const batch = med.available_batches?.[0];
    if (!batch) { alert("No stock available"); return; }

    // Price = Selling price (before GST) + GST% of selling price
    const gst = Number(batch.gst_rate ?? med.gst_rate) || 0;
    const basePrice = Number(batch.selling_price || med.selling_price) || 0;
    const priceWithGst = batch.selling_price_with_gst ?? withGst(basePrice, gst);

    setCart((prev) => {
      const existing = prev.find((c) => c.batch_id === batch.id);
      if (existing) {
        return prev.map((c) =>
          c.batch_id === batch.id ? { ...c, quantity: Number(c.quantity) + 1 } : c
        );
      }
      return [...prev, {
        medicine_id: med.id,
        medicine_name: med.name,
        batch_id: batch.id,
        batch_no: batch.batch_no,
        exp_date: batch.exp_date,
        unit: "strip",
        units_per_strip: med.units_per_strip,
        strips_per_box: med.strips_per_box,
        base_unit: med.base_unit,
        available: batch.qty,
        base_price: basePrice,              // price before GST (info only)
        gst_rate: gst,
        selling_price: priceWithGst,        // GST-inclusive; used for billing
        mrp: batch.mrp || med.mrp,
        cost_price: batch.cost_price || med.cost_price,
        hsn_code: med.hsn_code || "",
        discount_percent: 0,
        quantity: 1,
      }];
    });
    setSearch("");
    setResults([]);
  };

  const updateItem = (i, k, v) =>
    setCart((prev) => prev.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)));

  const removeItem = (i) => setCart((prev) => prev.filter((_, idx) => idx !== i));

  const factorOf = (it) => {
    if (it.unit === "box") return (it.units_per_strip || 1) * (it.strips_per_box || 1);
    if (it.unit === "strip") return it.units_per_strip || 1;
    return 1;
  };

  // line total = (price incl. GST) × quantity × (1 − discount%)
  const lineCalc = (it) => {
    const factor = factorOf(it);
    const qtyBase = (Number(it.quantity) || 0) * factor;
    const unitPrice = Number(it.selling_price) || 0;
    const gross = qtyBase * unitPrice;
    const total = gross * (1 - (Number(it.discount_percent) || 0) / 100);
    return { qtyBase, factor, total, unitPrice };
  };

  const subtotal = cart.reduce((s, it) => s + lineCalc(it).total, 0);
  const total = Math.max(0, subtotal - Number(globalDiscount || 0));

  const cashAmt = useCash ? Number(cash || 0) : 0;
  const onlineAmt = useOnline ? Number(online || 0) : 0;
  const paid = cashAmt + onlineAmt;
  const change = paid - total;

  const buildOnlineReference = () => {
    if (onlineRef.trim()) return `UTR:${onlineRef.trim()}`;
    return null;
  };

  const resetForm = () => {
    setCart([]);
    setUseCash(true);
    setUseOnline(false);
    setCash("");
    setOnline("");
    setOnlineRef("");
    setOnlineLast4("");
    setOnlineMethod("phonepe");
    setGlobalDiscount(0);
    setCustomer(null);
    setSaleType("walk_in");
  };

  const checkout = async () => {
    setError("");
    if (cart.length === 0) return setError("Cart is empty");

    if (saleType === "online" && !customer) {
      return setError("Please select an online customer");
    }

    if (!useCash && !useOnline) {
      return setError("Please select a payment method (Cash or Online)");
    }
    if (useCash && Number(cash) <= 0 && !useOnline) {
      return setError("Please enter a cash amount");
    }
    if (useOnline && Number(online) <= 0) {
      return setError("Please enter the online payment amount");
    }
    if (useOnline && !onlineRef.trim()) {
      return setError("Please enter the UTR / Transaction ID");
    }

    for (const it of cart) {
      const { qtyBase } = lineCalc(it);
      if (qtyBase > (it.available || 0)) {
        return setError(
          `Not enough stock for ${it.medicine_name}. Available: ${it.available} ${it.base_unit}s`
        );
      }
    }

    const payments = [];
    if (useCash && cashAmt > 0) {
      payments.push({ mode: "cash", amount: cashAmt });
    }
    if (useOnline && onlineAmt > 0) {
      payments.push({
        mode: onlineMethod,
        amount: onlineAmt,
        reference: buildOnlineReference(),
      });
    }

    const payload = {
      customer_id: customer ? customer.id : null,
      sale_type: saleType,
      discount: Number(globalDiscount) || 0,
      payment_mode: payments[0]?.mode || "credit",
      items: cart.map((it) => ({
        medicine_id: it.medicine_id,
        batch_id: it.batch_id,
        quantity: Number(it.quantity),
        unit: it.unit,
        selling_price: Number(it.selling_price),   // GST-inclusive price
        discount_percent: Number(it.discount_percent) || 0,
      })),
      payments,
    };

    try {
      const { data } = await api.post("/sales", payload);
      setSuccessInvoice(data);
      resetForm();
    } catch (e) {
      setError(e.response?.data?.message || "Checkout failed");
    }
  };

  return (
    <div className="grid grid-cols-3 gap-4">
      <div className="col-span-2">
        <h1 className="text-2xl font-bold mb-4">POS / Billing</h1>

        <Card className="mb-4">
          <Input autoFocus placeholder="🔍 Scan barcode or search medicine name..."
                 value={search} onChange={(e) => setSearch(e.target.value)} />
          {results.length > 0 && (
            <div className="mt-2 border rounded-lg max-h-72 overflow-y-auto divide-y">
              {results.map((m) => {
                const unitPrice = m.selling_price_with_gst ?? withGst(m.selling_price, m.gst_rate);
                return (
                  <button key={m.id} onClick={() => addToCart(m)} type="button"
                          className="w-full text-left px-3 py-2 hover:bg-emerald-50 text-sm flex justify-between">
                    <span>
                      <b>{m.name}</b>
                      <span className="text-slate-400"> · {m.generic_name}</span>
                      {m.available_batches.length === 0 &&
                        <span className="text-red-500 ml-2">Out of stock</span>}
                    </span>
                    <span className="text-slate-500">
                      {money(unitPrice)}/{m.base_unit}
                      {m.units_per_strip > 1 &&
                        ` · ${money(unitPrice * m.units_per_strip)}/strip`}
                      <span className="text-[10px] text-slate-400"> (incl. {m.gst_rate}% GST)</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-bold">Cart ({cart.length})</h2>
            {cart.length > 0 && (
              <button onClick={() => setCart([])}
                      className="text-xs font-semibold text-red-600 hover:underline">
                Clear cart
              </button>
            )}
          </div>

          {cart.length === 0 && (
            <Card>
              <p className="text-center text-slate-400 py-10">
                Scan or search medicines to add
              </p>
            </Card>
          )}

          <div className="space-y-3">
            {cart.map((it, i) => {
              const { total: lineTotal, qtyBase, factor } = lineCalc(it);
              const overStock = qtyBase > (it.available || 0);

              return (
                <Card key={i}
                      className={`!p-0 overflow-hidden ${overStock ? "border-red-300" : ""}`}>
                  <div className="flex items-center justify-between px-3 py-2 bg-emerald-50 border-b">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">
                        {i + 1}. {it.medicine_name}
                      </div>
                      <div className="text-xs text-slate-500">
                        Batch <b>{it.batch_no}</b>
                        {it.exp_date && <> · Exp {it.exp_date}</>}
                        {overStock && (
                          <span className="text-red-600 font-semibold ml-2">
                            ⚠ Only {it.available} {it.base_unit}s in stock
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="text-[10px] uppercase text-slate-400">Line total</div>
                        <div className="font-bold text-emerald-700 text-lg leading-tight">
                          {money(lineTotal)}
                        </div>
                      </div>
                      <button onClick={() => removeItem(i)}
                              className="text-red-500 hover:text-red-700 text-xl font-bold px-1"
                              title="Remove">×</button>
                    </div>
                  </div>

                  <div className="p-3 space-y-3">
                    <div className="grid grid-cols-3 gap-3">
                      <Field label="Unit">
                        <Select value={it.unit}
                                onChange={(e) => updateItem(i, "unit", e.target.value)}>
                          <option value="base">{it.base_unit}</option>
                          <option value="strip">Strip</option>
                          <option value="box">Box</option>
                        </Select>
                      </Field>
                      <Field label={`Qty (${it.unit === "base" ? it.base_unit : it.unit}s)`}>
                        <Input type="number" min="1" value={it.quantity}
                               onChange={(e) => updateItem(i, "quantity", e.target.value)} />
                      </Field>
                      <div className="self-end pb-2 text-xs text-slate-500">
                        = <b className="text-slate-800">{qtyBase}</b> {it.base_unit}s
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <Field label={`Price incl. GST / ${it.base_unit}`}>
                        <Input type="number" step="0.01" value={it.selling_price}
                               onChange={(e) => updateItem(i, "selling_price", e.target.value)} />
                      </Field>
                      <Field label="Discount %">
                        <Input type="number" min="0" max="100" value={it.discount_percent}
                               onChange={(e) => updateItem(i, "discount_percent", e.target.value)} />
                      </Field>
                      <div className="self-end pb-2 text-xs text-slate-500">
                        {it.units_per_strip > 1 && (
                          <>
                            {money(it.selling_price)}/{it.base_unit}{" · "}
                            {money((Number(it.selling_price) || 0) * (it.units_per_strip || 1))}/strip
                          </>
                        )}
                        <div className="text-[10px] text-slate-400">
                          Base {money(it.base_price)} + {it.gst_rate}% GST
                        </div>
                      </div>
                    </div>

                    <div className="text-xs bg-slate-50 rounded p-2 text-slate-600">
                      <b>{it.quantity}</b>{" "}
                      {it.unit === "base" ? it.base_unit : it.unit}
                      {Number(it.quantity) === 1 ? "" : "s"}
                      {" × "}<b>{factor}</b> {it.base_unit}{factor === 1 ? "" : "s"}
                      {" × "}<b>{money(it.selling_price)}</b>
                      {Number(it.discount_percent) > 0 && <> − <b>{it.discount_percent}%</b></>}
                      {" = "}
                      <b className="text-emerald-700">{money(lineTotal)}</b>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN */}
      <div className="space-y-4">
        <Card title="Customer">
          <div className="flex gap-2 mb-3">
            {[["walk_in", "Walk-in"], ["online", "Online"]].map(([v, label]) => (
              <button key={v} type="button"
                      onClick={() => { setSaleType(v); setCustomer(null); }}
                      className={`flex-1 py-1.5 rounded-lg text-sm font-semibold border ${
                        saleType === v
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "bg-white text-slate-600 border-slate-300"}`}>
                {label}
              </button>
            ))}
          </div>

          <CustomerPicker type={saleType} value={customer} onChange={setCustomer} />

          {saleType === "online" && customer && (
            <div className="mt-3 text-xs bg-blue-50 border border-blue-200 rounded p-2 text-slate-700">
              <div><b>{customer.name}</b> · {customer.phone}</div>
              {customer.address && <div className="mt-1">{customer.address}</div>}
            </div>
          )}
        </Card>

        <Card title="Payment">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-4 items-center">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useCash}
                  onChange={(e) => {
                    setUseCash(e.target.checked);
                    if (!e.target.checked) setCash("");
                  }}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span className="text-sm font-semibold text-slate-700">Cash</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useOnline}
                  onChange={(e) => {
                    setUseOnline(e.target.checked);
                    if (!e.target.checked) {
                      setOnline(""); setOnlineRef(""); setOnlineLast4("");
                    }
                  }}
                  className="w-4 h-4 accent-blue-600"
                />
                <span className="text-sm font-semibold text-slate-700">Online Payment</span>
              </label>
            </div>

            {useCash && (
              <div className="ml-2 pl-3 border-l-2 border-emerald-400 bg-emerald-50/50 rounded p-2 space-y-2">
                <Field label="Cash Amount *">
                  <Input type="number" placeholder="Enter cash received"
                         value={cash}
                         onChange={(e) => setCash(e.target.value)} />
                </Field>
              </div>
            )}

            {useOnline && (
              <div className="ml-2 pl-3 border-l-2 border-blue-400 bg-blue-50/50 rounded p-2 space-y-2">
                <Field label="Online Method *">
                  <Select value={onlineMethod}
                          onChange={(e) => setOnlineMethod(e.target.value)}>
                    <option value="phonepe">PhonePe</option>
                    <option value="gpay">Google Pay</option>
                    <option value="paytm">Paytm</option>
                    <option value="amazonpay">Amazon Pay</option>
                    <option value="bhim">BHIM UPI</option>
                    <option value="upi">Other UPI</option>
                    <option value="card">Card</option>
                    <option value="netbanking">Net Banking</option>
                  </Select>
                </Field>

                <Field label="Amount Paid *">
                  <Input type="number" placeholder="Enter amount"
                         value={online}
                         onChange={(e) => setOnline(e.target.value)} />
                </Field>

                <Field label="UTR / Transaction ID *">
                  <Input
                    placeholder="e.g. 123456789012"
                    value={onlineRef}
                    onChange={(e) => setOnlineRef(e.target.value)}
                  />
                </Field>
              </div>
            )}

            <Field label="Extra Discount">
              <Input type="number" value={globalDiscount}
                     onChange={(e) => setGlobalDiscount(e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card title="Summary">
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span>Subtotal (incl. GST)</span><span>{money(subtotal)}</span></div>
            <div className="flex justify-between"><span>Discount</span><span>− {money(globalDiscount)}</span></div>
            <div className="flex justify-between text-xl font-bold border-t pt-2">
              <span>Total</span><span>{money(total)}</span>
            </div>
            <div className="flex justify-between"><span>Paid</span><span>{money(paid)}</span></div>
            <div className={`flex justify-between font-semibold ${change < 0 ? "text-red-600" : "text-emerald-600"}`}>
              <span>{change < 0 ? "Balance Due" : "Change"}</span>
              <span>{money(Math.abs(change))}</span>
            </div>
          </div>
          {error && <p className="text-red-600 text-sm mt-3">{error}</p>}
          <Button className="w-full mt-4" onClick={checkout}>Complete Sale</Button>
        </Card>
      </div>

      {/* SUCCESS POPUP */}
      <Modal
        open={!!successInvoice}
        onClose={() => setSuccessInvoice(null)}
        title=""
      >
        {successInvoice && (
          <div className="text-center space-y-4 py-2">
            <div className="mx-auto w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center">
              <div className="w-12 h-12 rounded-full bg-emerald-500 flex items-center justify-center">
                <svg xmlns="http://www.w3.org/2000/svg"
                     className="h-7 w-7 text-white" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd"
                        d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                        clipRule="evenodd" />
                </svg>
              </div>
            </div>

            <h2 className="text-xl font-bold text-emerald-700">
              Payment Completed!
            </h2>

            <p className="text-sm text-slate-600">
              Invoice <b className="text-slate-900">{successInvoice.invoice_no}</b> has been created.
            </p>

            <div className="bg-slate-50 rounded-lg p-4 text-sm space-y-2 text-left">
              <div className="flex justify-between">
                <span className="text-slate-500">Customer</span>
                <span className="font-semibold">
                  {successInvoice.customer_name || "Walk-in"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total</span>
                <span className="font-semibold">{money(successInvoice.total)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Paid</span>
                <span className="font-semibold text-emerald-700">
                  {money(successInvoice.paid_amount)}
                </span>
              </div>
              {successInvoice.due_amount > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Balance Due</span>
                  <span className="font-semibold text-red-600">
                    {money(successInvoice.due_amount)}
                  </span>
                </div>
              )}

              {Array.isArray(successInvoice.payments) && successInvoice.payments.length > 0 && (
                <div className="border-t border-slate-200 pt-2 mt-2">
                  <div className="text-[10px] uppercase text-slate-500 font-bold mb-1">
                    Payment Details
                  </div>
                  {successInvoice.payments.map((p, i) => (
                    <div key={i} className="text-xs border-b border-slate-100 py-1 last:border-0">
                      <div className="flex justify-between">
                        <span className="font-semibold text-slate-700">
                          {paymentModeLabel(p.mode)}
                        </span>
                        <span className="font-semibold">{money(p.amount)}</span>
                      </div>
                      {p.reference && (
                        <div className="text-[10px] text-slate-500 mt-0.5 break-all">
                          {cleanReference(p.reference)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-center gap-3 pt-2">
              <Button variant="secondary" onClick={() => setSuccessInvoice(null)}>
                New Sale
              </Button>
              <Button
                onClick={() => {
                  const inv = successInvoice;
                  setSuccessInvoice(null);
                  setInvoice(inv);
                }}
              >
                View / Print Invoice
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* INVOICE MODAL */}
      <Modal open={!!invoice} onClose={() => setInvoice(null)} title="" wide>
        {invoice && <InvoiceView sale={invoice} />}
      </Modal>
    </div>
  );
}

/* ─────────── Scooter delivery illustration (inline SVG, print-safe) ─────────── */
function ScooterIllustration() {
  return (
    <svg viewBox="0 0 150 80" className="h-full w-auto" xmlns="http://www.w3.org/2000/svg"
         aria-label="Delivery scooter">
      {/* speed lines */}
      <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.85">
        <line x1="2" y1="30" x2="18" y2="30" />
        <line x1="0" y1="42" x2="14" y2="42" />
        <line x1="6" y1="54" x2="20" y2="54" />
      </g>

      {/* delivery box */}
      <g transform="translate(22,18)">
        <rect x="0" y="0" width="34" height="26" rx="4" fill="#ef4444" stroke="#ffffff" strokeWidth="1.5" />
        <rect x="14" y="6" width="6" height="14" rx="1" fill="#ffffff" />
        <rect x="10" y="10" width="14" height="6" rx="1" fill="#ffffff" />
      </g>

      {/* rear body */}
      <path d="M26 58 C26 46 38 42 54 44 L62 56 Z" fill="#fbbf24" />
      {/* seat */}
      <rect x="52" y="40" width="26" height="6" rx="3" fill="#111827" />
      {/* floorboard */}
      <rect x="58" y="54" width="42" height="6" rx="3" fill="#f59e0b" />
      {/* front shield */}
      <path d="M96 56 L106 24 L113 27 L110 58 Z" fill="#fbbf24" />
      {/* handlebar + headlight */}
      <line x1="106" y1="24" x2="100" y2="18" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
      <circle cx="114" cy="30" r="3.5" fill="#fef9c3" stroke="#ffffff" strokeWidth="1" />

      {/* rider */}
      <circle cx="68" cy="16" r="8" fill="#ffffff" />
      <rect x="62" y="11" width="14" height="6" rx="3" fill="#1e293b" />
      <line x1="68" y1="24" x2="66" y2="40" stroke="#ffffff" strokeWidth="8" strokeLinecap="round" />
      <line x1="70" y1="28" x2="100" y2="20" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" />
      <line x1="64" y1="44" x2="86" y2="54" stroke="#e2e8f0" strokeWidth="5" strokeLinecap="round" />

      {/* wheels */}
      <circle cx="38" cy="64" r="11" fill="#1f2937" stroke="#ffffff" strokeWidth="2" />
      <circle cx="38" cy="64" r="4" fill="#9ca3af" />
      <circle cx="108" cy="64" r="11" fill="#1f2937" stroke="#ffffff" strokeWidth="2" />
      <circle cx="108" cy="64" r="4" fill="#9ca3af" />
    </svg>
  );
}

/* ─────────── Advertisement footer strip ─────────── */
function AdFooter() {
  const forcePrintColors = {
    WebkitPrintColorAdjust: "exact",
    printColorAdjust: "exact",
  };

  return (
    <div
      className="relative overflow-hidden text-white"
      style={{
        background: "linear-gradient(100deg, #26338f 0%, #3b4fb5 55%, #5a6ee0 100%)",
        ...forcePrintColors,
      }}
    >
      <style>{`
        @keyframes pos-scooter-ride { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-2px); } }
        @keyframes pos-road-move { from { background-position: 0 0; } to { background-position: -40px 0; } }
        .pos-scooter { animation: pos-scooter-ride 0.9s ease-in-out infinite; }
        .pos-road { animation: pos-road-move 0.8s linear infinite; }
        @media print { .pos-scooter, .pos-road { animation: none !important; } }
      `}</style>

      {/* decorative circles */}
      <div className="absolute -right-6 -top-8 h-24 w-24 rounded-full bg-white/10" />
      <div className="absolute right-24 -bottom-10 h-20 w-20 rounded-full bg-white/10" />

      <div className="relative flex items-center gap-3 px-4 pt-2 pb-3">
        {/* Scooter */}
        <div className="pos-scooter h-[60px] shrink-0">
          <ScooterIllustration />
        </div>

        {/* Headline */}
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[9px] font-bold uppercase tracking-[0.25em] text-yellow-300">
            Primaria Pharmacy
          </div>
          <div className="text-[20px] font-black italic tracking-tight leading-none mt-0.5">
            2-HOUR <span className="text-yellow-300">EXPRESS DELIVERY</span>
          </div>
          <div className="text-[10px] mt-1 text-blue-100">
            Medicines at your doorstep · within Guntur city limits
          </div>

          {/* Contact Numbers */}
          <div className="mt-2 flex flex-col gap-1.5 text-[10px] leading-snug">
            {/* General Number */}
            <div className="flex items-center gap-1">
              <span className="font-semibold">General Number:</span>
              <a
                href="tel:+918121222571"
                className="font-bold underline decoration-white/50"
              >
                +91 81212 22571
              </a>
            </div>

            {/* Highlighted Order Number */}
            <div className="inline-flex items-center gap-1.5 w-fit rounded-md bg-yellow-300 px-2 py-1 text-slate-900 shadow-md">
              <span className="font-black uppercase">📞 Order Now:</span>
              <a
                href="tel:+919247966505"
                className="font-black text-[12px] underline decoration-slate-900"
              >
                +91 92479 66505
              </a>
            </div>
          </div>
        </div>

        {/* Offer badge */}
        <div
          className="shrink-0 rotate-[-3deg] rounded-lg bg-yellow-300 px-3 py-1.5 text-center text-slate-900 shadow-md"
          style={forcePrintColors}
        >
          <div className="text-[9px] font-bold uppercase leading-none">Free Delivery</div>
          <div className="text-[15px] font-black leading-tight">on orders ₹1,000+</div>
          <div className="text-[8px] font-semibold leading-none">&amp; all subscription orders</div>
        </div>
      </div>

      {/* Road */}
      <div className="h-[6px] bg-slate-900/80" style={forcePrintColors}>
        <div
          className="pos-road h-full w-full"
          style={{
            backgroundImage:
              "repeating-linear-gradient(90deg, #fde047 0 20px, transparent 20px 40px)",
            backgroundSize: "40px 2px",
            backgroundRepeat: "repeat-x",
            backgroundPosition: "0 center",
            ...forcePrintColors,
          }}
        />
      </div>
    </div>
  );
}

/* ─────────── Invoice template ─────────── */
function InvoiceView({ sale }) {
  const totalInWords = numberToWords(sale.total);

  // Sub Total shown WITHOUT GST so that: Sub Total − Discount + Tax = Grand Total
  // e.g. 800 − 0 + 40 = 840
  const subTotalExGst = Math.round(
    ((Number(sale.total) || 0) + (Number(sale.discount) || 0) - (Number(sale.tax_amount) || 0)) * 100
  ) / 100;

  useEffect(() => {
    const originalTitle = document.title;
    const safeCustomerName = (sale.customer_name || "Walk-in_Customer").replace(/[^a-z0-9]/gi, "_");
    document.title = safeCustomerName;
    return () => { document.title = originalTitle; };
  }, [sale]);

  const payments = Array.isArray(sale.payments) ? sale.payments : [];
  const hasCash = payments.some((p) => (p.mode || "").toLowerCase() === "cash");
  const hasOnline = payments.some((p) => (p.mode || "").toLowerCase() !== "cash");
  const overallPaymentType =
    hasCash && hasOnline ? "Cash + Online"
    : hasOnline ? "Online Payment"
    : "Cash";

  return (
    <div className="print-invoice bg-white text-slate-900 text-[11px] font-sans">

      {/* Hide modal header / close button when printing */}
      <style type="text/css" media="print">
        {`
          @media print {
            .modal-header,
            [class*="Modal"] > div:first-child,
            [class*="modal"] > div:first-child {
              display: none !important;
            }
            .print\\:hidden {
              display: none !important;
            }
          }
        `}
      </style>

      <div className="border border-slate-800">

        {/* Header */}
        <div className="grid grid-cols-12 border-b border-slate-800">
          <div className="col-span-6 p-2 border-r border-slate-800">
            <div className="flex items-start gap-2">
              <img src="/primaria.png" alt="Primaria"
                   className="h-12 w-auto object-contain"
                   onError={(e) => { e.currentTarget.style.display = "none"; }} />
              <div>
                <div className="font-bold text-[13px] leading-tight">
                  PRIMARIA PHARMACY
                </div>
                <div className="leading-tight">5/8 Brodipet, Guntur, AP</div>
                <div className="leading-tight">Phone: 9247966505</div>
                <div className="leading-tight">Email: info@primariacare.com</div>
                <div className="leading-tight mt-1">
                  <span className="font-bold text-[12px] text-red-700 bg-red-50 px-1 py-0.5 rounded border border-red-200">
                    GSTIN: 37AAQCP0312B1ZT
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="col-span-3 p-2 border-r border-slate-800 flex flex-col items-center justify-center text-center">
            <div className="font-bold text-[14px] tracking-wider">** TAX INVOICE **</div>
            <div className="mt-1 text-[10px]">
              {sale.payment_status === "paid" ? "PAID" :
               sale.payment_status === "partial" ? "PARTIAL" : "CREDIT"}
            </div>
          </div>

          <div className="col-span-3 p-2">
            <Row label="Bill No:" value={sale.invoice_no} />
            <Row label="Date:" value={new Date(sale.sale_date).toLocaleDateString("en-IN")} />
            <Row label="Time:" value={new Date(sale.sale_date).toLocaleTimeString("en-IN")} />
            <Row label="Payment:" value={overallPaymentType} />
          </div>
        </div>

        {/* Customer */}
        <div className="grid grid-cols-12 border-b border-slate-800">
          <div className="col-span-6 p-2 border-r border-slate-800">
            <div className="font-bold">To,</div>
            <div className="font-bold text-[12px]">
              {sale.customer_name || "Walk-in Customer"}
            </div>
            {sale.customer_phone && <div>Phone: {sale.customer_phone}</div>}
            {sale.customer_address && <div>{sale.customer_address}</div>}
          </div>
          <div className="col-span-6 p-2">
            {sale.doctor_name && <Row label="Doctor:" value={sale.doctor_name} />}
            {sale.prescription_no && <Row label="Rx No:" value={sale.prescription_no} />}
            {sale.notes && <Row label="Notes:" value={sale.notes} />}
          </div>
        </div>

        {/* Items */}
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-slate-100 border-b border-slate-800">
              <th className="border-r border-slate-800 px-1 py-1 text-center w-8">S.N</th>
              <th className="border-r border-slate-800 px-1 py-1 text-left">PRODUCT NAME</th>
              <th className="border-r border-slate-800 px-1 py-1 text-center">HSN</th>
              <th className="border-r border-slate-800 px-1 py-1 text-center">BATCH</th>
              <th className="border-r border-slate-800 px-1 py-1 text-center">EXP</th>
              <th className="border-r border-slate-800 px-1 py-1 text-center">QTY</th>
              <th className="border-r border-slate-800 px-1 py-1 text-right">MRP</th>
              <th className="border-r border-slate-800 px-1 py-1 text-right">RATE (incl. GST)</th>
              <th className="border-r border-slate-800 px-1 py-1 text-right">DIS%</th>
              <th className="border-r border-slate-800 px-1 py-1 text-right">GST%</th>
              <th className="px-1 py-1 text-right">AMOUNT</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((it, i) => (
              <tr key={it.id} className="border-b border-slate-300">
                <td className="border-r border-slate-300 px-1 py-0.5 text-center">{i + 1}</td>
                <td className="border-r border-slate-300 px-1 py-0.5">{it.medicine_name}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-center">{it.hsn_code || "-"}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-center">{it.batch_no}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-center">
                  {it.exp_date ? it.exp_date.slice(2, 7) : "-"}
                </td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-center">{it.quantity}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-right">{money(it.mrp)}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-right">{money(it.selling_price)}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-right">{it.discount_percent || 0}</td>
                <td className="border-r border-slate-300 px-1 py-0.5 text-right">{it.gst_rate ?? 12}</td>
                <td className="px-1 py-0.5 text-right font-semibold">{money(it.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals */}
        <div className="grid grid-cols-12 border-t border-slate-800">
          <div className="col-span-7 p-2 border-r border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-600">Amount in words</div>
            <div className="font-semibold">Rupees {totalInWords} Only</div>
          </div>
          <div className="col-span-5 p-2 text-[11px]">
            <Row label="Sub Total:" value={money(subTotalExGst)} />
            <Row label="Discount:" value={"− " + money(sale.discount)} />
            <Row label="Tax (GST):" value={money(sale.tax_amount)} />
            <div className="flex justify-between font-bold border-t border-slate-400 mt-1 pt-1">
              <span>GRAND TOTAL:</span>
              <span>{money(sale.total)}</span>
            </div>
            <Row label="Paid:" value={money(sale.paid_amount)} />
            <div className="flex justify-between font-bold">
              <span>Balance:</span>
              <span className={sale.due_amount > 0 ? "text-red-700" : ""}>
                {money(sale.due_amount)}
              </span>
            </div>
          </div>
        </div>

        {/* Payment Details */}
        {payments.length > 0 && (
          <div className="border-t border-slate-800 p-2">
            <div className="text-[10px] uppercase font-bold text-slate-600 mb-1">
              Payment Details
            </div>
            <table className="w-full text-[10px] border-collapse">
              <thead>
                <tr className="bg-slate-50">
                  <th className="border border-slate-300 px-1 py-0.5 text-left">Method</th>
                  <th className="border border-slate-300 px-1 py-0.5 text-right">Amount</th>
                  <th className="border border-slate-300 px-1 py-0.5 text-left">UTR / Reference</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="border border-slate-300 px-1 py-0.5">
                      {paymentModeLabel(p.mode)}
                    </td>
                    <td className="border border-slate-300 px-1 py-0.5 text-right">
                      {money(p.amount)}
                    </td>
                    <td className="border border-slate-300 px-1 py-0.5 break-all">
                      {cleanReference(p.reference) || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ─────────── FOOTER ─────────── */}
        <div className="border-t border-slate-800">
          {/* Terms + signature */}
          <div className="grid grid-cols-12">
            <div className="col-span-7 p-3 border-r border-slate-800 text-[10px] text-slate-500 italic">
              Goods once sold will not be taken back. Please verify your prescription and items before billing.
              <div className="mt-2 not-italic text-[11px] text-slate-700">
                Thank you for choosing us for your family's health!
              </div>
            </div>
            <div className="col-span-5 p-3 text-right text-[11px]">
              <div className="font-bold text-slate-900">For PRIMARIA PHARMACY</div>
              <div className="mt-6 text-slate-600">Authorised Signatory</div>
            </div>
          </div>

          {/* 🛵 Advertisement banner */}
          <AdFooter />
        </div>
      </div>

      <div className="flex justify-end gap-3 mt-4 print:hidden">
        <Button variant="secondary" onClick={() => window.print()}>
          🖨 Print
        </Button>
      </div>
    </div>
  );
}

/* ─── Tiny helper: label + value row ─── */
function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-slate-600">{label}</span>
      <span className="font-medium text-right">{value}</span>
    </div>
  );
}