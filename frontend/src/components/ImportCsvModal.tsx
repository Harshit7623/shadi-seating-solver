import { useEffect, useRef, useState } from "react";
import { Check, Download, FileSpreadsheet, LoaderCircle, Upload } from "lucide-react";
import { Modal } from "@/components/Modal";
import type { ImportMode, ImportPartiesRequest } from "@/types/contracts";
import { parsePartyCsv, type ParsedPartyCsv } from "@/venue/partyCsv";

interface ImportCsvModalProps {
  open: boolean;
  isImporting: boolean;
  serverError?: string | null;
  onClose: () => void;
  onImport: (request: ImportPartiesRequest) => Promise<boolean>;
  onDownloadTemplate: () => void;
}

export function ImportCsvModal({
  open,
  isImporting,
  serverError = null,
  onClose,
  onImport,
  onDownloadTemplate,
}: ImportCsvModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedPartyCsv | null>(null);
  const [mode, setMode] = useState<ImportMode>("replace");
  const [readError, setReadError] = useState<string | null>(null);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [isReading, setIsReading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFileName(null);
    setParsed(null);
    setMode("replace");
    setReadError(null);
    setSubmitFailed(false);
    setIsReading(false);
    if (inputRef.current) inputRef.current.value = "";
  }, [open]);

  const chooseFile = async (file: File | undefined) => {
    setReadError(null);
    setSubmitFailed(false);
    setParsed(null);
    setFileName(file?.name ?? null);
    if (!file) return;
    setIsReading(true);
    try {
      const text = await file.text();
      setParsed(parsePartyCsv(text));
    } catch {
      setReadError("That file could not be read. Choose a UTF-8 CSV file and try again.");
    } finally {
      setIsReading(false);
    }
  };

  const submit = async () => {
    if (!parsed?.valid) return;
    setSubmitFailed(false);
    const saved = await onImport({ mode, parties: parsed.validParties });
    if (saved) {
      onClose();
    } else {
      setSubmitFailed(true);
    }
  };

  const submitError = submitFailed
    ? (serverError || "The CSV could not be imported. Check the rows or your connection and try again.")
    : null;

  const rowErrors = parsed?.rows.filter((row) => row.errors.length > 0) ?? [];

  return (
    <Modal
      open={open}
      title="Import families"
      description="Upload a CSV to replace the guest list or append new families. Nothing changes until you confirm the preview."
      onClose={onClose}
      className="import-modal"
    >
      <div className="import-body" data-testid="import-csv-modal">
        <div className="import-upload-row">
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="Choose CSV file"
            onChange={(event) => void chooseFile(event.target.files?.[0])}
            disabled={isImporting || isReading}
            data-testid="import-csv-input"
          />
          <button
            type="button"
            className="button secondary import-choose-button"
            onClick={() => inputRef.current?.click()}
            disabled={isImporting || isReading}
            data-testid="import-csv-choose"
          >
            <Upload size={13} />
            Choose CSV
          </button>
          <button
            type="button"
            className="text-link-button"
            onClick={onDownloadTemplate}
            disabled={isImporting}
            data-testid="import-download-template"
          >
            <Download size={12} />
            Download CSV Template
          </button>
        </div>
        {fileName ? (
          <p className="import-file-name">
            <FileSpreadsheet size={13} />
            {fileName}
          </p>
        ) : (
          <p className="import-helper">
            Headers: <code>party_name,size,wheelchair_count,elderly,draught_sensitive,infant</code>
          </p>
        )}

        {isReading ? (
          <p className="import-helper" role="status">
            <LoaderCircle size={12} className="spin" /> Reading CSV…
          </p>
        ) : null}

        {readError ? (
          <p className="form-error" role="alert">
            {readError}
          </p>
        ) : null}
        {parsed?.errors.map((error) => (
          <p key={error} className="form-error" role="alert">
            {error}
          </p>
        ))}

        {parsed && parsed.rows.length > 0 ? (
          <section className="csv-preview-card" data-testid="csv-preview">
            <div className="csv-preview-head">
              <div>
                <span className="eyebrow">IMPORT PREVIEW</span>
                <b>
                  {parsed.families} {parsed.families === 1 ? "family" : "families"} ·{" "}
                  {parsed.guests} guests
                </b>
              </div>
              <span className={`csv-validation-chip${parsed.valid ? " valid" : " invalid"}`}>
                {parsed.valid ? <Check size={11} /> : null}
                {parsed.valid ? "Ready" : `${rowErrors.length} row issue${rowErrors.length === 1 ? "" : "s"}`}
              </span>
            </div>
            {rowErrors.length > 0 ? (
              <ul className="csv-error-list">
                {rowErrors.slice(0, 5).map((row) => (
                  <li key={row.row}>
                    <b>Row {row.row}:</b> {row.errors.join(" ")}
                  </li>
                ))}
                {rowErrors.length > 5 ? <li>+{rowErrors.length - 5} more rows need attention.</li> : null}
              </ul>
            ) : null}
            <div className="csv-preview-rows">
              {parsed.rows.slice(0, 5).map((row) => (
                <div
                  key={`${row.row}-${row.name}`}
                  className={`csv-preview-row${row.errors.length > 0 ? " invalid" : ""}`}
                >
                  <span>{row.name || "Unnamed family"}</span>
                  <small>
                    {row.size || "?"} guests
                    {row.wheelchair_count > 0 ? ` · ${row.wheelchair_count} wheelchair` : ""}
                    {row.elderly ? " · elderly" : ""}
                    {row.draught_sensitive ? " · draught-sensitive" : ""}
                    {row.infant ? " · infant" : ""}
                  </small>
                </div>
              ))}
              {parsed.rows.length > 5 ? (
                <small className="csv-more-rows">+{parsed.rows.length - 5} more families in this file</small>
              ) : null}
            </div>
          </section>
        ) : null}

        {parsed ? (
          <div className="import-mode" role="radiogroup" aria-label="Import mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === "replace"}
              className={mode === "replace" ? "active" : ""}
              onClick={() => setMode("replace")}
              disabled={isImporting}
              data-testid="import-mode-replace"
            >
              <b>Replace Current List</b>
              <small>Clears existing families, rules, and active plans.</small>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "append"}
              className={mode === "append" ? "active" : ""}
              onClick={() => setMode("append")}
              disabled={isImporting}
              data-testid="import-mode-append"
            >
              <b>Append</b>
              <small>Adds these families to the current guest list.</small>
            </button>
          </div>
        ) : null}

        {submitError ? (
          <p className="form-error" role="alert" data-testid="import-submit-error">
            {submitError}
          </p>
        ) : null}

        <div className="family-form-actions">
          <button
            type="button"
            className="button secondary"
            onClick={onClose}
            disabled={isImporting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void submit()}
            disabled={!parsed?.valid || isImporting}
            data-testid="import-csv-submit"
          >
            {isImporting ? <LoaderCircle size={13} className="spin" /> : <Upload size={13} />}
            {isImporting
              ? "Importing…"
              : mode === "replace"
                ? "Replace Current List"
                : "Append Families"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
