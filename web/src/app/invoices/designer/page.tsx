"use client";

import { useEffect, useState } from "react";
import "./designer.css";
import Link from "next/link";
import { ArrowLeft, Plus, Printer, RotateCcw, Trash2 } from "lucide-react";

type Line = { id: number; description: string; quantity: string; rate: string };
type Draft = { logo: string; template: string; color: string; business: string; businessDetails: string; client: string; clientDetails: string; invoice: string; date: string; due: string; currency: string; notes: string; lines: Line[] };
const initial: Draft = {
  logo: "",
  template: "classic",
  color: "#283a53",
  business: "",
  businessDetails: "",
  client: "",
  clientDetails: "",
  invoice: "",
  date: "",
  due: "",
  currency: "USD",
  notes: "",
  lines: [{ id: 1, description: "", quantity: "", rate: "" }],
};
const logoTypes = ["image/png", "image/jpeg", "image/webp"];

async function prepareLogo(file: File) {
  if (!logoTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a PNG, JPEG, or WebP image under 5 MB.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing is unavailable.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}

const presets = [
  { id: "classic", name: "Formal", description: "Traditional letterhead", color: "#283a53" },
  { id: "studio", name: "Risograph", description: "Bold ink and halftone", color: "#a33a50" },
  { id: "minimal", name: "Folio", description: "Warm paper and serif type", color: "#38604d" },
  { id: "modern", name: "Blueprint", description: "Grid and technical type", color: "#2955a4" },
] as const;
const colors = ["#283a53", "#a33a50", "#38604d", "#2955a4", "#a2522e", "#685195"];
const money = (value: number, currency: string) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number.isFinite(value) ? value : 0);

export default function InvoiceDesigner() {
  const [draft, setDraft] = useState<Draft>(initial);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { try { const saved = localStorage.getItem("octuol-invoice-draft-v1"); if (saved) { const parsed = JSON.parse(saved); if (Array.isArray(parsed.lines) && parsed.lines.length) setDraft({
      ...initial,
      ...parsed,
      logo: typeof parsed.logo === "string" && parsed.logo.startsWith("data:image/png;base64,") ? parsed.logo : "",
    }); } } catch { /* Keep the default when stored data is unavailable. */ } setLoaded(true); }, []);
  useEffect(() => { if (!loaded) return;
    try {
      localStorage.setItem("octuol-invoice-draft-v1", JSON.stringify(draft));
      setStorageError(false);
    } catch {
      setStorageError(true);
    } }, [draft, loaded]);
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  async function addLogo(file: File) {
    setLogoBusy(true);
    setLogoError("");
    try {
      update("logo", await prepareLogo(file));
    } catch (error) {
      setLogoError(error instanceof Error && error.message.startsWith("Choose")
        ? error.message
        : "This image could not be opened. Try another file.");
    } finally {
      setLogoBusy(false);
    }
  }

  const updateLine = (id: number, key: keyof Line, value: string) => update("lines", draft.lines.map((line) => line.id === id ? { ...line, [key]: value } : line));
  const total = draft.lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.rate) || 0), 0);
  return <main className="main invoice-designer"><div className="container"><div className="designer-heading"><div><Link href="/invoices" className="designer-back"><ArrowLeft size={15}/> Back to invoices</Link><h1>Design your invoice</h1><p>Choose a template, add your business details, and save it as a PDF.</p></div><button className="btn btn-primary" disabled={logoBusy} onClick={() => window.print()}><Printer size={17}/> Print or save PDF</button></div>
  <div className="designer-layout">
    <section className="designer-controls" aria-label="Invoice design controls">
      <div className="designer-panel">
        <div className="designer-panel-head">
          <div><h2>Choose a style</h2><p>Each template has its own layout and palette.</p></div>
          <button className="designer-reset" disabled={logoBusy} onClick={() => { setDraft(initial); setLogoError(""); }}>
            <RotateCcw size={14} /> Reset
          </button>
        </div>
        <div className="preset-grid" role="group" aria-label="Invoice templates">
          {presets.map((preset) => {
            const selected = draft.template === preset.id;
            return (
              <button
                type="button"
                key={preset.id}
                aria-pressed={selected}
                onClick={() => setDraft((current) => ({
                  ...current,
                  template: preset.id,
                  color: current.template === preset.id ? current.color : preset.color,
                }))}
                className={`preset-option${selected ? " selected" : ""}`}
              >
                <span
                  className={`preset-thumb preset-${preset.id}`}
                  style={{ "--accent": selected ? draft.color : preset.color } as React.CSSProperties}
                  aria-hidden="true"
                >
                  <b>Invoice</b><i /><i /><i />
                </span>
                <strong>{preset.name}</strong>
                <small>{preset.description}</small>
              </button>
            );
          })}
        </div>
        <span className="designer-label" id="accent-label">Accent color</span>
        <div className="color-options" role="group" aria-labelledby="accent-label">
          {colors.map((color) => (
            <button
              type="button"
              key={color}
              aria-label={`Select ${color}`}
              aria-pressed={draft.color === color}
              onClick={() => update("color", color)}
              style={{ background: color }}
              className={draft.color === color ? "selected" : ""}
            />
          ))}
          <label className="custom-color" title="Choose a custom color">
            <input type="color" aria-label="Custom accent color" value={draft.color} onChange={(e) => update("color", e.target.value)} />
            <Plus size={16} aria-hidden="true" />
          </label>
        </div>
      </div>
      <div className="designer-panel">
        <h2>Business logo</h2>
        <p id="logo-help">PNG, JPEG, or WebP up to 5 MB. The image stays in this browser and appears on your PDF.</p>
        <input
          type="file"
          className="logo-input"
          aria-label="Business logo"
          aria-describedby={logoError ? "logo-help logo-error" : "logo-help"}
          accept="image/png,image/jpeg,image/webp"
          disabled={logoBusy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void addLogo(file);
          }}
        />
        {logoBusy && <p className="logo-feedback" role="status">Preparing logo…</p>}
        {logoError && <p className="logo-feedback logo-error" role="alert" id="logo-error">{logoError}</p>}
        {draft.logo && (
          <button type="button" className="designer-reset logo-remove" disabled={logoBusy}
            onClick={() => { update("logo", ""); setLogoError(""); }}>
            <Trash2 size={14} aria-hidden="true" /> Remove logo
          </button>
        )}
      </div>
  <div className="designer-panel"><h2>Invoice details</h2><p>These details appear on your document.</p><div className="designer-fields"><label>Business name<input placeholder="Business or studio name" value={draft.business} onChange={(e) => update("business", e.target.value)}/></label><label>Business details<textarea rows={2} value={draft.businessDetails} onChange={(e) => update("businessDetails", e.target.value)}/></label><label>Bill to<input placeholder="Client or company name" value={draft.client} onChange={(e) => update("client", e.target.value)}/></label><label>Client details<textarea rows={2} value={draft.clientDetails} onChange={(e) => update("clientDetails", e.target.value)}/></label><label>Invoice number<input placeholder="Invoice reference" value={draft.invoice} onChange={(e) => update("invoice", e.target.value)}/></label><label>Currency<select value={draft.currency} onChange={(e) => update("currency", e.target.value)}><option>USD</option><option>EUR</option><option>GBP</option><option>CAD</option><option>AUD</option><option>GHS</option></select></label><label>Invoice date<input type="date" value={draft.date} onChange={(e) => update("date", e.target.value)}/></label><label>Due date<input type="date" value={draft.due} onChange={(e) => update("due", e.target.value)}/></label></div></div>
  <div className="designer-panel"><h2>Line items</h2><p>Add the work or products you’re billing for.</p>{draft.lines.map((line, index) => <div className="line-editor" key={line.id}><label>Description<input placeholder="Product or service" value={line.description} onChange={(e) => updateLine(line.id, "description", e.target.value)}/></label><label>Quantity<input type="number" min="0" step="any" value={line.quantity} onChange={(e) => updateLine(line.id, "quantity", e.target.value)}/></label><label>Rate<input type="number" min="0" step="any" value={line.rate} onChange={(e) => updateLine(line.id, "rate", e.target.value)}/></label><button aria-label={`Remove line item ${index + 1}`} disabled={draft.lines.length === 1} onClick={() => update("lines", draft.lines.filter((item) => item.id !== line.id))}><Trash2 size={16}/></button></div>)}<button className="add-line" onClick={() => update("lines", [...draft.lines, { id: Date.now(), description: "", quantity: "", rate: "" }])}><Plus size={15}/> Add line item</button><label className="designer-notes">Notes<textarea rows={3} value={draft.notes} onChange={(e) => update("notes", e.target.value)}/></label></div><p className="designer-disclosure">This document is a local draft. It does not create or settle an on-chain invoice. {storageError ? " This browser could not save your edits. Keep this tab open until you export your invoice." : " Your draft is saved in this browser."}</p></section>
  <section className="preview-area"><div className="preview-heading"><div><h2>Invoice preview</h2></div><small>Updates as you edit</small></div><article className={`invoice-paper invoice-${draft.template}`} style={{ "--accent": draft.color } as React.CSSProperties}><div className="paper-header"><div>
    {draft.logo && <div className="paper-logo-frame">
      {/* This image is prepared locally from the user's file. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="paper-logo" src={draft.logo} alt="Business logo" />
    </div>}<div className="paper-brand">{draft.business}</div><div className="paper-muted preserve">{draft.businessDetails}</div></div><div className="paper-heading"><span>INVOICE</span><strong>{draft.invoice || "—"}</strong></div></div><div className="paper-parties"><div><span className="paper-label">BILL TO</span><strong>{draft.client}</strong><p className="preserve">{draft.clientDetails}</p></div><div><span className="paper-label">DETAILS</span><p>Issued <strong>{draft.date || "—"}</strong></p><p>Due <strong>{draft.due || "—"}</strong></p></div></div><div className="paper-table"><div className="paper-table-head"><span>DESCRIPTION</span><span>QTY</span><span>RATE</span><span>AMOUNT</span></div>{draft.lines.map((line) => <div className="paper-row" key={line.id}><span>{line.description || "—"}</span><span>{line.quantity || "0"}</span><span>{money(Number(line.rate), draft.currency)}</span><span>{money((Number(line.quantity) || 0) * (Number(line.rate) || 0), draft.currency)}</span></div>)}</div><div className="paper-total"><span>Total due</span><strong>{money(total, draft.currency)}</strong></div>{draft.notes && <div className="paper-notes"><span className="paper-label">NOTES</span><p className="preserve">{draft.notes}</p></div>}{draft.business && <div className="paper-footer">{draft.business}</div>}</article></section></div></div></main>;
}
