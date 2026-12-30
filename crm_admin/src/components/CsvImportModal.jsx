import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { downloadCsv, parseCsv } from '../utils/csv';
import { useToast } from './ToastContext';

export default function CsvImportModal({
  title = 'Import CSV',
  subtitle = 'Upload a CSV file to bulk import records.',
  sampleFilename = 'sample.csv',
  sampleHeaders = [],
  sampleRows = [],
  previewColumns = [],
  prepareRows,
  importRow,
  onImported,
  onClose,
}) {
  const { addToast } = useToast();
  const fileInputRef = useRef(null);

  const [fileName, setFileName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [prepared, setPrepared] = useState(null);
  const [error, setError] = useState('');
  const [importResult, setImportResult] = useState(null);

  async function processFile(file) {
    if (!file) return;
    setError('');
    setImportResult(null);
    setParsing(true);
    setFileName(file.name);
    try {
      const text = await file.text();
      const { headers, records } = parseCsv(text);
      if (headers.length === 0 || records.length === 0) {
        setPrepared(null);
        setError('CSV file is empty or missing data rows.');
        return;
      }
      const mapped = await prepareRows(records, headers);
      setPrepared(mapped);
    } catch (err) {
      setPrepared(null);
      setError(err.message || 'Failed to parse CSV file.');
    } finally {
      setParsing(false);
    }
  }

  function handleFileChange(e) {
    const file = e.target.files?.[0];
    processFile(file);
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  }

  async function handleStartImport() {
    if (!prepared) return;
    const validRows = prepared.filter((r) => r.valid);
    if (validRows.length === 0) {
      addToast('No valid rows to import', 'error');
      return;
    }

    setImporting(true);
    setError('');
    setProgress({ done: 0, total: validRows.length });

    let successCount = 0;
    const failures = [];

    for (let i = 0; i < validRows.length; i += 1) {
      const item = validRows[i];
      try {
        await importRow(item.payload);
        successCount += 1;
      } catch (err) {
        failures.push(`Row ${item.rowNumber}: ${err.message}`);
      }
      setProgress({ done: i + 1, total: validRows.length });
    }

    setImporting(false);
    setImportResult({
      successCount,
      failedCount: failures.length,
      skippedCount: prepared.length - validRows.length,
      failures,
    });

    if (successCount > 0) {
      addToast(
        `Imported ${successCount} record${successCount === 1 ? '' : 's'} successfully`,
        'success'
      );
      await onImported?.();
    } else {
      addToast('No records were imported', 'error');
    }
  }

  function handleDownloadSample() {
    downloadCsv(sampleFilename, sampleHeaders, sampleRows);
  }

  const validCount = prepared ? prepared.filter((r) => r.valid).length : 0;
  const invalidCount = prepared ? prepared.length - validCount : 0;

  return (
    <div className="modal-backdrop" onClick={() => !importing && onClose()}>
      <div
        className="modal-panel modal-panel-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="row"
          style={{ justifyContent: 'space-between', marginBottom: 14 }}
        >
          <div className="row" style={{ gap: 10 }}>
            <div className="brand-icon-badge" style={{ width: 36, height: 36 }}>
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h3 style={{ margin: 0 }}>{title}</h3>
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                {subtitle}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={importing}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        <div
          className={`csv-dropzone ${dragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => !importing && fileInputRef.current?.click()}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={handleFileChange}
            disabled={importing}
          />
          <Upload size={24} color="var(--primary)" />
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            {fileName ? fileName : 'Click to choose a CSV file or drag & drop'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Supports standard UTF-8 .csv files with header row
          </div>
        </div>

        <div
          className="row"
          style={{
            justifyContent: 'space-between',
            marginTop: 10,
            marginBottom: 14,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleDownloadSample}
            disabled={importing}
          >
            <Download size={14} />
            Download Sample CSV
          </button>

          {prepared && (
            <div className="row" style={{ gap: 8, fontSize: 12.5 }}>
              <span className="badge badge-blue">
                Total: {prepared.length}
              </span>
              <span className="badge badge-green">Ready: {validCount}</span>
              {invalidCount > 0 && (
                <span className="badge badge-red">
                  Skipped: {invalidCount}
                </span>
              )}
            </div>
          )}
        </div>

        {parsing && (
          <div className="alert" style={{ background: 'var(--surface-muted)' }}>
            Parsing CSV file...
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        {prepared && prepared.length > 0 && (
          <div className="table-wrap" style={{ maxHeight: 260, marginBottom: 14 }}>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  {previewColumns.map((col) => (
                    <th key={col.key}>{col.label}</th>
                  ))}
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {prepared.slice(0, 25).map((item) => (
                  <tr key={item.rowNumber}>
                    <td>{item.rowNumber}</td>
                    {previewColumns.map((col) => (
                      <td key={col.key}>{item.preview[col.key] || '—'}</td>
                    ))}
                    <td>
                      {item.valid ? (
                        <span className="badge badge-green">
                          <CheckCircle2 size={12} style={{ marginRight: 4 }} />
                          Ready
                        </span>
                      ) : (
                        <span className="badge badge-red" title={item.error}>
                          <AlertCircle size={12} style={{ marginRight: 4 }} />
                          {item.error}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {prepared && prepared.length > 25 && (
          <div
            style={{
              fontSize: 12,
              color: 'var(--text-muted)',
              marginBottom: 12,
            }}
          >
            Showing first 25 of {prepared.length} rows.
          </div>
        )}

        {importing && (
          <div style={{ marginBottom: 14 }}>
            <div
              className="row"
              style={{
                justifyContent: 'space-between',
                fontSize: 12.5,
                marginBottom: 6,
              }}
            >
              <span>Importing records...</span>
              <strong>
                {progress.done} / {progress.total}
              </strong>
            </div>
            <div className="chart-bar-track">
              <div
                className="chart-bar-fill"
                style={{
                  width: `${
                    progress.total > 0
                      ? Math.round((progress.done / progress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {importResult && (
          <div
            className={`alert ${
              importResult.failedCount > 0 && importResult.successCount === 0
                ? 'alert-error'
                : 'alert-success'
            }`}
          >
            <div>
              <strong>Import finished:</strong> {importResult.successCount}{' '}
              imported
              {importResult.skippedCount > 0
                ? `, ${importResult.skippedCount} skipped`
                : ''}
              {importResult.failedCount > 0
                ? `, ${importResult.failedCount} failed`
                : ''}
              .
            </div>
            {importResult.failures.length > 0 && (
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
                {importResult.failures.slice(0, 5).map((f, idx) => (
                  <li key={idx}>{f}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={importing}
          >
            {importResult ? 'Close' : 'Cancel'}
          </button>
          {!importResult && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleStartImport}
              disabled={importing || parsing || validCount === 0}
            >
              <Upload size={15} />
              {importing
                ? `Importing (${progress.done}/${progress.total})...`
                : `Import ${validCount} Row${validCount === 1 ? '' : 's'}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
