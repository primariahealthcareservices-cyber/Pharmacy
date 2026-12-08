import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import api, { money } from "../api/client";
import { Card, Modal, Button, Input, Select, Field, Table, Badge } from "../components/ui";

// NOTE: reorder_level / max_level were removed from the form. They are not
// sent to the backend, so the backend / model defaults are kept.
const EMPTY = {
  name: "", generic_name: "", brand_name: "", category_name: "", manufacturer_id: "",
  medicine_type: "Tablet", dosage_form: "", strength: "", composition: "",
  pack_type: "", description: "", hsn_code: "", is_prescription: false,

  base_unit: "tablet",
  units_per_strip: 10,
  strips_per_box: 10,

  gst_rate: 12, mrp: 0, cost_price: 0, selling_price: 0,
  wholesale_price: 0, min_selling_price: 0,
  rack_location: "", barcode: "", sku: "", is_active: true,

  init_qty: 0,
  init_qty_box: 0,
  init_entry_unit: "tablet",
  init_batch_no: "",
  init_mfg_date: "",
  init_exp_date: "",
  init_cost_price: 0,
  init_mrp: 0,
  init_selling_price: 0,
};

const SEND_FIELDS = Object.keys(EMPTY).filter((k) => !k.startsWith("init_"));
const NUMERIC_INT = ["units_per_strip", "strips_per_box"];
const NUMERIC_FLOAT = [
  "gst_rate", "mrp", "cost_price", "selling_price",
  "wholesale_price", "min_selling_price",
];
const FK_FIELDS = ["manufacturer_id"];

const MEDICINE_TYPES = [
  "Tablet", "Capsule", "Syrup", "Injection",
  "Ointment", "Drops", "Powder", "Inhaler", "Cylinder",
  "Soap",
];

const SIMPLE_UNIT_TYPES = new Set([
  "Syrup", "Powder", "Cylinder", "Injection",
  "Ointment", "Drops", "Inhaler", "Soap",
]);

const DEFAULT_UNIT_FOR_TYPE = {
  Syrup: "bottle",
  Powder: "packet",
  Cylinder: "cylinder",
  Injection: "vial",
  Ointment: "tube",
  Drops: "bottle",
  Inhaler: "inhaler",
  Capsule: "capsule",
  Tablet: "tablet",
  Soap: "soap",
};

const isSimpleType = (t) => SIMPLE_UNIT_TYPES.has(t);
const unitForType = (t) => DEFAULT_UNIT_FOR_TYPE[t] || "tablet";

// Selling price + GST% of selling price
const withGst = (price, gst) =>
  Math.round((Number(price) || 0) * (1 + (Number(gst) || 0) / 100) * 100) / 100;

const plural = (unit, n) => {
  if (unit === "ml") return unit;
  return n === 1 ? unit : `${unit}s`;
};

function toBaseQty(entryQty, entryUnit, ups, spb, simple = false, isSoap = false, boxQty = 0) {
  const q = Math.floor(Number(entryQty)) || 0;
  const bq = Math.floor(Number(boxQty)) || 0;
  const u = Math.max(1, Math.floor(Number(ups)) || 1);
  const s = Math.max(1, Math.floor(Number(spb)) || 1);

  if (simple) {
    if (isSoap) return q + (bq * u);
    return q;
  }

  if (q <= 0) return 0;
  if (entryUnit === "box") return q * s * u;
  if (entryUnit === "strip") return q * u;
  return q;
}

export default function Medicines() {
  const [rows, setRows] = useState([]);
  const [manufacturers, setManufacturers] = useState([]);
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [editBatchId, setEditBatchId] = useState(null);
  const [otherBatches, setOtherBatches] = useState([]);
  const [addedCount, setAddedCount] = useState(0);
  const [deleting, setDeleting] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [exporting, setExporting] = useState(false);

  const load = async () => {
    try {
      const { data } = await api.get("/medicines", {
        params: {
          q,
          low_stock: lowOnly ? 1 : 0,
          medicine_type: typeFilter || undefined,
        },
      });
      setRows(data);
    } catch (err) {
      console.error("Load medicines failed:", err.response?.data || err.message);
    }
  };

  // Export the complete medicine catalogue, independent of the current page filters.
  const exportMedicines = async () => {
    setExporting(true);
    try {
      const { data } = await api.get("/medicines", {
        params: { export_all: 1 },
      });

      if (!Array.isArray(data) || data.length === 0) {
        alert("There are no medicines to export.");
        return;
      }

      const allKeys = [...new Set(data.flatMap((medicine) => Object.keys(medicine)))];
      const exportRows = data.map((medicine) => {
        const row = {};
        allKeys.forEach((key) => {
          const value = medicine[key];
          const heading = key
            .replace(/_/g, " ")
            .replace(/\b\w/g, (letter) => letter.toUpperCase());
          row[heading] =
            value === null || value === undefined
              ? ""
              : typeof value === "object"
                ? JSON.stringify(value)
                : value;
        });
        return row;
      });

      const worksheet = XLSX.utils.json_to_sheet(exportRows);
      worksheet["!cols"] = allKeys.map((key) => ({
        wch: Math.min(Math.max(key.length + 4, 14), 32),
      }));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Medicines");
      const date = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(workbook, `Medicines_Export_${date}.xlsx`);
    } catch (err) {
      console.error("Export medicines failed:", err.response?.data || err.message);
      alert(err.response?.data?.message || "Unable to export medicines. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [q, lowOnly, typeFilter]);

  useEffect(() => {
    api.get("/manufacturers").then((r) => setManufacturers(r.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = form.medicine_type;
    const simple = isSimpleType(t);

    setForm((prev) => {
      if (prev.medicine_type !== t) return prev;
      const nextUnit = unitForType(t);

      if (simple) {
        const isSoap = t === "Soap";
        const resetUnits = isSoap ? prev.units_per_strip : 1;
        const resetStrips = isSoap ? prev.strips_per_box : 1;

        if (
          prev.base_unit === nextUnit &&
          prev.init_entry_unit === "base" &&
          prev.units_per_strip === resetUnits &&
          prev.strips_per_box === resetStrips
        ) {
          return prev;
        }
        return {
          ...prev,
          base_unit: nextUnit,
          init_entry_unit: "base",
          units_per_strip: resetUnits,
          strips_per_box: resetStrips,
        };
      }

      if (prev.base_unit !== "tablet" && prev.base_unit !== "capsule") {
        return { ...prev, base_unit: "tablet", init_entry_unit: "tablet" };
      }
      return prev;
    });
  }, [form.medicine_type, open]);

  const openCreate = () => {
    setEditing(null);
    setEditBatchId(null);
    setOtherBatches([]);
    setForm(EMPTY);
    setError("");
    setAddedCount(0);
    setOpen(true);
  };

  const openEdit = async (r) => {
    const clean = {};
    Object.keys(EMPTY).forEach((k) => {
      if (k.startsWith("init_")) clean[k] = EMPTY[k];
      else clean[k] = r[k] !== undefined && r[k] !== null ? r[k] : EMPTY[k];
    });

    if (clean.base_unit === "box" || clean.base_unit === "strip") {
      clean.base_unit = unitForType(clean.medicine_type);
    }
    if (isSimpleType(clean.medicine_type)) {
      clean.base_unit = unitForType(clean.medicine_type);
      if (clean.medicine_type !== "Soap") {
        clean.units_per_strip = 1;
        clean.strips_per_box = 1;
      }
      clean.init_entry_unit = "base";
    }

    if (!clean.category_name && r.category?.name) {
      clean.category_name = r.category.name;
    }
    setEditing(r);
    setForm(clean);
    setError("");
    setEditBatchId(null);
    setOtherBatches([]);
    setAddedCount(0);
    setOpen(true);

    try {
      const { data } = await api.get(`/medicines/${r.id}/batches`);
      if (data.length > 0) {
        const primary = data[0];
        setEditBatchId(primary.id);
        setOtherBatches(data.slice(1));
        const hasEntry = !!primary.entry_qty;

        let initQty = hasEntry ? primary.entry_qty : primary.qty || 0;
        let initQtyBox = 0;
        if (clean.medicine_type === "Soap" && hasEntry && primary.entry_unit === "box") {
          initQtyBox = primary.entry_qty;
          initQty = 0;
        } else if (clean.medicine_type === "Soap" && !hasEntry) {
          initQty = primary.qty || 0;
        }

        setForm((prev) => ({
          ...prev,
          init_qty: initQty,
          init_qty_box: initQtyBox,
          init_entry_unit: hasEntry ? primary.entry_unit || "base" : "base",
          init_batch_no: primary.batch_no || "",
          init_mfg_date: primary.mfg_date || "",
          init_exp_date: primary.exp_date || "",
          init_cost_price: primary.cost_price ?? 0,
          init_mrp: primary.mrp ?? 0,
          init_selling_price: primary.selling_price ?? 0,
        }));
      }
    } catch { /* no batches */ }
  };

  const handleDelete = async (medicine, skipConfirm = false) => {
    if (!skipConfirm) {
      const ok = window.confirm(
        `Delete "${medicine.name}"?\n\nThis will remove the medicine and all its batches. This cannot be undone.`
      );
      if (!ok) return;
    }

    setDeleting(medicine.id);
    try {
      await api.delete(`/medicines/${medicine.id}`);
      setRows((prev) => prev.filter((r) => r.id !== medicine.id));
      load();
    } catch (err) {
      const status = err.response?.status;
      const data = err.response?.data;
      let msg = data?.message;
      if (!msg) {
        if (status === 409) msg = `Cannot delete "${medicine.name}" because it is referenced by existing sales, purchases or stock movements.`;
        else if (status === 500) msg = `Server error while deleting "${medicine.name}".`;
        else msg = `Delete failed (${status || "network"})`;
      }
      alert(msg);
    } finally {
      setDeleting(null);
    }
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const buildPayload = () => {
    const payload = {};
    SEND_FIELDS.forEach((k) => {
      let v = form[k];
      if (typeof v === "string" && v.trim() === "") v = null;
      if (FK_FIELDS.includes(k)) {
        payload[k] = v === null || v === "" ? null : Number(v) || null;
      } else if (k === "units_per_strip" || k === "strips_per_box") {
        payload[k] = Math.max(1, Math.floor(Number(v)) || 1);
      } else if (NUMERIC_INT.includes(k) || NUMERIC_FLOAT.includes(k)) {
        payload[k] = v === null || v === "" ? 0 : Number(v) || 0;
      } else if (k === "is_prescription" || k === "is_active") {
        payload[k] = Boolean(v);
      } else {
        payload[k] = v === "" ? null : v;
      }
    });
    return payload;
  };

  const buildBatchPayload = () => ({
    batch_no: form.init_batch_no?.trim() || "OPENING",
    entry_qty: Math.floor(Number(form.init_qty)) || 0,
    entry_qty_box: form.medicine_type === "Soap" ? (Math.floor(Number(form.init_qty_box)) || 0) : 0,
    entry_unit: isSimpleType(form.medicine_type) ? "base" : (form.init_entry_unit || "base"),
    mfg_date: form.init_mfg_date || null,
    exp_date: form.init_exp_date || null,
    cost_price: Number(form.init_cost_price) || Number(form.cost_price) || 0,
    mrp: Number(form.init_mrp) || Number(form.mrp) || 0,
    // batch selling price is also stored BEFORE GST
    selling_price: Number(form.init_selling_price) || Number(form.selling_price) || 0,
    gst_rate: Number(form.gst_rate) || 12,
  });

  const validateStock = () => {
    const simple = isSimpleType(form.medicine_type);
    const upsVal = Math.max(1, Math.floor(Number(form.units_per_strip)) || 1);
    const spbVal = Math.max(1, Math.floor(Number(form.strips_per_box)) || 1);
    const qtyVal = Math.floor(Number(form.init_qty)) || 0;
    const boxQtyVal = Math.floor(Number(form.init_qty_box)) || 0;

    if (qtyVal < 0 || boxQtyVal < 0) { setError("Quantity cannot be negative."); return null; }

    if (simple) {
      if (form.medicine_type === "Soap" && boxQtyVal > 0 && upsVal < 1) {
        setError("Soaps per Box must be at least 1.");
        return null;
      }
      return qtyVal;
    }

    if (form.init_entry_unit === "strip" && qtyVal > 0 && upsVal < 1) {
      setError(`${plural(form.base_unit, 2)} per Strip must be at least 1.`);
      return null;
    }
    if (form.init_entry_unit === "box" && qtyVal > 0 && spbVal < 1) {
      setError("Strips per Box must be at least 1.");
      return null;
    }
    return qtyVal;
  };

  const save = async (e) => {
    e.preventDefault();
    setError("");

    const qtyVal = validateStock();
    if (qtyVal === null) return;

    try {
      if (editing) {
        await api.put(`/medicines/${editing.id}`, buildPayload());
        if (editBatchId) {
          await api.put(
            `/medicines/${editing.id}/batches/${editBatchId}`,
            buildBatchPayload()
          );
        } else if (qtyVal > 0 || (form.medicine_type === "Soap" && form.init_qty_box > 0)) {
          await api.post(`/medicines/${editing.id}/batches`, buildBatchPayload());
        }
      } else {
        const payload = buildPayload();
        if (qtyVal > 0 || (form.medicine_type === "Soap" && form.init_qty_box > 0)) {
          payload.initial_batch = buildBatchPayload();
        }
        await api.post("/medicines", payload);
      }
      setOpen(false);
      load();
    } catch (err) {
      const data = err.response?.data;
      setError(data?.message || `Save failed (${err.response?.status || "network"})`);
    }
  };

  const saveAndAddAnother = async (e) => {
    e.preventDefault();
    setError("");

    const qtyVal = validateStock();
    if (qtyVal === null) return;

    try {
      const payload = buildPayload();
      if (qtyVal > 0 || (form.medicine_type === "Soap" && form.init_qty_box > 0)) {
        payload.initial_batch = buildBatchPayload();
      }
      await api.post("/medicines", payload);

      setAddedCount((c) => c + 1);

      setForm({
        ...EMPTY,
        manufacturer_id: form.manufacturer_id,
        category_name: form.category_name,
        medicine_type: form.medicine_type,
        base_unit: form.base_unit,
        units_per_strip: form.units_per_strip,
        strips_per_box: form.strips_per_box,
        gst_rate: form.gst_rate,
        init_entry_unit: form.init_entry_unit,
      });

      load();
    } catch (err) {
      const data = err.response?.data;
      setError(data?.message || `Save failed (${err.response?.status || "network"})`);
    }
  };

  const simpleType = isSimpleType(form.medicine_type);
  const isSoap = form.medicine_type === "Soap";
  const ups = Math.max(1, Math.floor(Number(form.units_per_strip)) || 1);
  const spb = Math.max(1, Math.floor(Number(form.strips_per_box)) || 1);
  const entryQty = Math.floor(Number(form.init_qty)) || 0;
  const entryBoxQty = Math.floor(Number(form.init_qty_box)) || 0;

  const totalBase = toBaseQty(
    entryQty,
    form.init_entry_unit,
    ups,
    spb,
    simpleType,
    isSoap,
    entryBoxQty
  );

  const unitKey = simpleType ? "base" : form.init_entry_unit;

  const mfgName = manufacturers.find(
    (m) => String(m.id) === String(form.manufacturer_id)
  )?.name;

  const priceWithGst = withGst(form.selling_price, form.gst_rate);

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <h1 className="text-2xl font-bold">Medicines</h1>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={exportMedicines}
            disabled={exporting}
          >
            {exporting ? "Exporting..." : "↓ Export Excel"}
          </Button>
          <Button onClick={openCreate}>+ New Medicine</Button>
        </div>
      </div>

      <Card>
        <div className="flex flex-wrap gap-3 mb-3 items-center">
          <Input
            placeholder="Search name / generic / barcode..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="max-w-md"
          />

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase text-slate-500">Type</span>
            <Select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-w-[160px]"
            >
              <option value="">All Types</option>
              {MEDICINE_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </Select>
            {typeFilter && (
              <button
                type="button"
                onClick={() => setTypeFilter("")}
                className="text-xs text-slate-500 hover:text-red-600 font-semibold"
                title="Clear type filter"
              >
                ✕ Clear
              </button>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={lowOnly}
              onChange={(e) => setLowOnly(e.target.checked)}
            />
            Low stock only
          </label>
        </div>

        <Table
          rows={rows}
          columns={[
            { key: "name", label: "Medicine", render: (r) => (
              <div>
                <div className="font-semibold">{r.name}</div>
                <div className="text-xs text-slate-400">{r.generic_name || "—"}</div>
              </div>
            )},
            { key: "medicine_type", label: "Type" },
            { key: "category_name", label: "Category" },
            { key: "manufacturer_name", label: "Distributor" },
            { key: "pack", label: "Pack", render: (r) => {
              if (r.medicine_type === "Soap") {
                return `${r.units_per_strip || 1} ${r.base_unit} / box`;
              }
              return r.is_simple_unit
                ? `${r.units_per_strip || 1} ${r.base_unit}`
                : `${r.units_per_strip} ${r.base_unit}/strip · ${r.strips_per_box} strip/box`;
            }},
            { key: "stock", label: "Stock", render: (r) => (
              <div>
                <Badge tone={r.low_stock ? "red" : "green"}>
                  {r.stock} {plural(r.base_unit, r.stock)}
                </Badge>
                {r.stock > 0 && !r.is_simple_unit && (
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {r.stock} ÷ {r.units_per_strip} ={" "}
                    {Math.floor(r.stock / Math.max(1, r.units_per_strip))} strip
                    {Math.floor(r.stock / Math.max(1, r.units_per_strip)) === 1 ? "" : "s"}
                  </div>
                )}
              </div>
            )},
            { key: "cost_price", label: "Cost/unit", render: (r) => money(r.cost_price) },
            { key: "mrp", label: "MRP/unit", render: (r) => money(r.mrp) },
            { key: "selling_price", label: "Sell/unit (incl. GST)", render: (r) => (
              <div>
                <div className="font-semibold">
                  {money(r.selling_price_with_gst ?? withGst(r.selling_price, r.gst_rate))}
                </div>
                <div className="text-[10px] text-slate-400">
                  {money(r.selling_price)} + {r.gst_rate}%
                </div>
              </div>
            )},
            { key: "_a", label: "", render: (r) => (
              <div className="flex items-center gap-3">
                <button
                  onClick={() => openEdit(r)}
                  className="text-blue-600 text-xs font-semibold hover:underline"
                >
                  Edit
                </button>
                <button
                  onClick={() => setConfirmDelete(r)}
                  disabled={deleting === r.id}
                  title="Delete medicine"
                  className={`text-xs font-semibold hover:underline ${
                    deleting === r.id
                      ? "text-slate-400 cursor-not-allowed"
                      : "text-red-600"
                  }`}
                >
                  {deleting === r.id ? "Deleting…" : "🗑 Delete"}
                </button>
              </div>
            )},
          ]}
        />
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} wide
             title={editing ? `Edit Medicine — ${editing.name}` : "New Medicine"}>
        <form onSubmit={save} className="grid grid-cols-3 gap-4">

          {addedCount > 0 && !editing && (
            <div className="col-span-3 bg-emerald-50 border border-emerald-200 rounded p-2 text-xs text-emerald-800 flex items-center justify-between">
              <span>
                ✅ <b>{addedCount}</b> medicine{addedCount === 1 ? "" : "s"} added
                {mfgName ? ` to ${mfgName}` : ""}. Keep going or close to finish.
              </span>
              <button
                type="button"
                onClick={() => setAddedCount(0)}
                className="text-emerald-700 font-semibold"
              >
                Reset
              </button>
            </div>
          )}

          <div className="col-span-2">
            <Field label="Medicine Name *">
              <Input value={form.name} onChange={set("name")} required />
            </Field>
          </div>
          <Field label="Barcode"><Input value={form.barcode} onChange={set("barcode")} /></Field>

          <Field label="Generic Name"><Input value={form.generic_name} onChange={set("generic_name")} /></Field>
          <Field label="Brand"><Input value={form.brand_name} onChange={set("brand_name")} /></Field>
          <Field label="Type">
            <Select value={form.medicine_type} onChange={set("medicine_type")}>
              {MEDICINE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </Select>
          </Field>

          <Field label="Category">
            <Input
              value={form.category_name}
              onChange={set("category_name")}
              placeholder="Enter category name"
            />
          </Field>
          <Field label="Distributor">
            <Select value={form.manufacturer_id} onChange={set("manufacturer_id")}>
              <option value="">—</option>
              {manufacturers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label="Strength"><Input value={form.strength} onChange={set("strength")} /></Field>

          <Field label="Dosage Form"><Input value={form.dosage_form} onChange={set("dosage_form")} /></Field>
          <Field label="Pack Type"><Input value={form.pack_type} onChange={set("pack_type")} /></Field>
          <Field label="HSN Code"><Input value={form.hsn_code} onChange={set("hsn_code")} /></Field>

          <Field label="Composition"><Input value={form.composition} onChange={set("composition")} /></Field>
          <Field label="Rack Location"><Input value={form.rack_location} onChange={set("rack_location")} /></Field>
          <div></div>

          <div className="col-span-3">
            <Field label="Description"><Input value={form.description} onChange={set("description")} /></Field>
          </div>

          <div className="col-span-3 border-t pt-3 mt-1">
            <p className="text-xs font-bold uppercase text-emerald-700 mb-2">
              Pricing {simpleType && `(per ${form.base_unit})`}
            </p>
          </div>
          <Field label="GST %">
            <Input type="number" step="0.01" value={form.gst_rate} onChange={set("gst_rate")} />
          </Field>
          <Field label={`Cost Price / ${simpleType ? form.base_unit : "unit"}`}>
            <Input type="number" step="0.01" value={form.cost_price} onChange={set("cost_price")} />
          </Field>
          <Field label={`MRP / ${simpleType ? form.base_unit : "unit"}`}>
            <Input type="number" step="0.01" value={form.mrp} onChange={set("mrp")} />
          </Field>

          <Field label={`Selling Price (before GST) / ${simpleType ? form.base_unit : "unit"}`}>
            <Input type="number" step="0.01" value={form.selling_price} onChange={set("selling_price")} />
          </Field>
          <Field label="Selling Price incl. GST (auto)">
            <Input
              readOnly
              value={priceWithGst.toFixed(2)}
              className="bg-emerald-50 font-bold text-emerald-700"
            />
          </Field>
          <div className="text-xs text-slate-500 self-end pb-2">
            {Number(form.selling_price) || 0} + {Number(form.gst_rate) || 0}% GST
            {" = "}
            <b>{priceWithGst.toFixed(2)}</b>
            {priceWithGst > Number(form.mrp) && Number(form.mrp) > 0 && (
              <div className="text-red-600 font-semibold">⚠ Price with GST is above MRP</div>
            )}
          </div>

          <Field label="Wholesale Price">
            <Input type="number" step="0.01" value={form.wholesale_price} onChange={set("wholesale_price")} />
          </Field>
          <Field label="Min Selling Price">
            <Input type="number" step="0.01" value={form.min_selling_price} onChange={set("min_selling_price")} />
          </Field>
          <div></div>

          <label className="col-span-3 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_prescription}
                   onChange={(e) => setForm({ ...form, is_prescription: e.target.checked })} />
            Prescription required
          </label>

          <div className="col-span-3 border-t pt-3 mt-1">
            <p className="text-xs font-bold uppercase text-emerald-700 mb-2">
              {editing ? "Stock" : "Opening Stock (optional)"}
            </p>
            <p className="text-xs text-slate-500 mb-2">
              {simpleType
                ? `Enter how many ${plural(form.base_unit, 2)} you have.`
                : "Pick how you're entering stock. Only the fields needed for that unit will show."}
            </p>
          </div>

          {simpleType && !isSoap && (
            <>
              <Field label={`No. of ${plural(form.base_unit, 2)}`}>
                <Input
                  type="number"
                  min="0"
                  step="1"
                  value={form.init_qty}
                  onChange={set("init_qty")}
                  placeholder="0"
                />
              </Field>
              <div className="col-span-2 bg-emerald-50 rounded p-3 flex flex-col justify-center">
                <div className="text-xs text-slate-600">Total stock</div>
                <div className="text-xl font-bold text-emerald-700">
                  {totalBase} {plural(form.base_unit, totalBase)}
                </div>
              </div>
            </>
          )}

          {isSoap && (
            <>
              <Field label={`No. of ${plural(form.base_unit, 2)}`}>
                <Input type="number" min="0" step="1" value={form.init_qty}
                       onChange={set("init_qty")} placeholder="0" />
              </Field>
              <Field label="No. of Boxes">
                <Input type="number" min="0" step="1" value={form.init_qty_box}
                       onChange={set("init_qty_box")} placeholder="0" />
              </Field>
              <Field label={`No. of ${plural(form.base_unit, 2)} per Box`}>
                <Input type="number" min="1" step="1" value={form.units_per_strip}
                       onChange={set("units_per_strip")} />
              </Field>

              <div className="col-span-3 bg-emerald-50 rounded p-3 mt-1">
                <div className="text-xs text-slate-600">Total stock</div>
                <div className="text-xl font-bold text-emerald-700">
                  {totalBase} {plural(form.base_unit, totalBase)}
                </div>
                {(entryQty > 0 || entryBoxQty > 0) && (
                  <div className="text-xs text-slate-500 mt-1">
                    {entryQty > 0 && <>{entryQty} loose {plural(form.base_unit, entryQty)}</>}
                    {entryQty > 0 && entryBoxQty > 0 && " + "}
                    {entryBoxQty > 0 && <>{entryBoxQty} box{entryBoxQty === 1 ? "" : "es"} × {ups} = {entryBoxQty * ups} {plural(form.base_unit, entryBoxQty * ups)}</>}
                    {" = "} {totalBase} {plural(form.base_unit, totalBase)}
                  </div>
                )}
              </div>
            </>
          )}

          {!simpleType && (
            <>
              <Field label="Enter stock in">
                <Select value={form.init_entry_unit} onChange={set("init_entry_unit")}>
                  <option value="tablet">{plural(form.base_unit, 2)}</option>
                  <option value="strip">Strips</option>
                  <option value="box">Boxes</option>
                </Select>
              </Field>

              {unitKey === "tablet" && (
                <Field label={`No. of ${plural(form.base_unit, 2)}`}>
                  <Input type="number" min="0" step="1" value={form.init_qty}
                         onChange={set("init_qty")} placeholder="0" />
                </Field>
              )}

              {unitKey === "strip" && (
                <>
                  <Field label="No. of Strips">
                    <Input type="number" min="0" step="1" value={form.init_qty}
                           onChange={set("init_qty")} placeholder="0" />
                  </Field>
                  <Field label={`No. of ${plural(form.base_unit, 2)} per Strip`}>
                    <Input type="number" min="1" step="1" value={form.units_per_strip}
                           onChange={set("units_per_strip")} />
                  </Field>
                </>
              )}

              {unitKey === "box" && (
                <>
                  <Field label="No. of Boxes">
                    <Input type="number" min="0" step="1" value={form.init_qty}
                           onChange={set("init_qty")} placeholder="0" />
                  </Field>
                  <Field label="No. of Strips per Box">
                    <Input type="number" min="1" step="1" value={form.strips_per_box}
                           onChange={set("strips_per_box")} />
                  </Field>
                  <Field label={`No. of ${plural(form.base_unit, 2)} per Strip`}>
                    <Input type="number" min="1" step="1" value={form.units_per_strip}
                           onChange={set("units_per_strip")} />
                  </Field>
                </>
              )}

              <div className="col-span-3 bg-emerald-50 rounded p-3 mt-1">
                <div className="text-xs text-slate-600">Total stock</div>
                <div className="text-xl font-bold text-emerald-700">
                  {totalBase} {plural(form.base_unit, totalBase)}
                </div>
                {unitKey === "strip" && entryQty > 0 && (
                  <div className="text-xs text-slate-500 mt-1">
                    {entryQty} strip{entryQty === 1 ? "" : "s"} × {ups} {form.base_unit}/strip = {totalBase} {plural(form.base_unit, totalBase)}
                  </div>
                )}
                {unitKey === "box" && entryQty > 0 && (
                  <div className="text-xs text-slate-500 mt-1">
                    {entryQty} box{entryQty === 1 ? "" : "es"} × {spb} strips/box × {ups} {form.base_unit}/strip = {totalBase} {plural(form.base_unit, totalBase)}
                  </div>
                )}
              </div>
            </>
          )}

          <Field label="Batch No.">
            <Input value={form.init_batch_no}
                   onChange={set("init_batch_no")} placeholder="OPENING" />
          </Field>
          <Field label="Expiry Date">
            <Input type="date" value={form.init_exp_date}
                   onChange={set("init_exp_date")} />
          </Field>
          <Field label="Mfg Date">
            <Input type="date" value={form.init_mfg_date}
                   onChange={set("init_mfg_date")} />
          </Field>

          <Field label={`Batch Cost Price${simpleType ? ` / ${form.base_unit}` : ""}`}>
            <Input type="number" step="0.01" value={form.init_cost_price}
                   onChange={set("init_cost_price")}
                   placeholder={String(form.cost_price || 0)} />
          </Field>
          <Field label={`Batch MRP${simpleType ? ` / ${form.base_unit}` : ""}`}>
            <Input type="number" step="0.01" value={form.init_mrp}
                   onChange={set("init_mrp")}
                   placeholder={String(form.mrp || 0)} />
          </Field>
          <Field label={`Batch Selling Price (before GST)${simpleType ? ` / ${form.base_unit}` : ""}`}>
            <Input type="number" step="0.01" value={form.init_selling_price}
                   onChange={set("init_selling_price")}
                   placeholder={String(form.selling_price || 0)} />
          </Field>

          {editing && otherBatches.length > 0 && (
            <>
              <div className="col-span-3 border-t pt-3 mt-1">
                <p className="text-xs font-bold uppercase text-slate-500 mb-2">
                  Other Batches ({otherBatches.length}) — not editable here
                </p>
              </div>
              <div className="col-span-3 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-1">Batch No.</th>
                      <th>Entered As</th>
                      <th>Current Stock</th>
                      <th>Expiry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {otherBatches.map((b) => (
                      <tr key={b.id} className="border-b last:border-0">
                        <td className="py-1 font-medium">{b.batch_no}</td>
                        <td>
                          {b.entry_qty || b.qty}{" "}
                          {b.entry_unit === "box"
                            ? "box"
                            : b.entry_unit === "strip"
                            ? "strip"
                            : form.base_unit}
                        </td>
                        <td>{b.qty} {plural(form.base_unit, b.qty)}</td>
                        <td>{b.exp_date || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {error && <p className="col-span-3 text-red-600 text-sm">{error}</p>}

          <div className="col-span-3 flex justify-end gap-3 pt-3 border-t">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {!editing && (
              <Button
                type="button"
                variant="secondary"
                onClick={saveAndAddAnother}
                className="border-emerald-600 text-emerald-700"
              >
                Save &amp; Add Another
              </Button>
            )}
            <Button type="submit">
              {editing ? "Save Changes" : "Save Medicine"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title="Delete Medicine"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Are you sure you want to delete <b>{confirmDelete?.name}</b>?
            <br />
            This will also remove all its batches and stock history.
            <span className="text-red-600 font-semibold"> This action cannot be undone.</span>
          </p>
          <div className="flex justify-end gap-3 pt-3 border-t">
            <Button variant="secondary" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={async () => {
                const med = confirmDelete;
                setConfirmDelete(null);
                if (med) await handleDelete(med, true);
              }}
            >
              Yes, Delete
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}