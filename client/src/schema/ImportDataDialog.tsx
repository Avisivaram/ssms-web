import React, { useState } from 'react';
import Button from '../common/Button';
import ErrorBlock from '../common/ErrorBlock';
import Input from '../common/Input';
import Modal from '../common/Modal';
import Select from '../common/Select';
import message from '../common/message';
import { api } from '../utilities/api';
import styles from './ImportDataDialog.module.css';

interface Props {
  connectionId: string;
  database: string;
  onClose: () => void;
  onImported: () => void;
}

interface Preview {
  columns: string[];
  rows: string[][];
  rowCount: number;
  columnCount: number;
}

const MAX_FILE_BYTES = 200 * 1024 * 1024;

export default function ImportDataDialog({
  connectionId,
  database,
  onClose,
  onImported,
}: Props) {
  const [file, setFile] = useState<File>();
  const [delimiter, setDelimiter] = useState('');
  const [qualifier, setQualifier] = useState('"');
  const [header, setHeader] = useState(true);
  const [table, setTable] = useState('');
  const [working, setWorking] = useState<'preview' | 'import'>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');

  async function submit(action: 'preview' | 'import') {
    if (working || !file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('Choose a file no larger than 200 MiB.');
      return;
    }
    setWorking(action);
    setError('');
    try {
      const query = new URLSearchParams({
        delimiter,
        qualifier: delimiter === 'line' ? 'none' : qualifier,
        header: String(header),
      });
      if (action === 'preview') {
        query.set('preview', 'true');
      } else {
        query.set('table', table.trim());
      }
      const endpoint = `/api/connections/${encodeURIComponent(
        connectionId
      )}/databases/${encodeURIComponent(database)}/import?${query}`;
      const result = await api.importDelimitedData<Preview>(endpoint, file);
      if (!result.data) {
        setError(result.error || 'Could not complete the request.');
        return;
      }
      if (action === 'preview') {
        setPreview(result.data);
      } else {
        const count = result.data.rowCount;
        message.success(
          `Imported ${count.toLocaleString()} ${
            count === 1 ? 'row' : 'rows'
          } into dbo.${table.trim()}.`
        );
        onImported();
      }
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not read the file.'
      );
    } finally {
      setWorking(undefined);
    }
  }

  return (
    <Modal
      title={`Import data into ${database}`}
      visible
      width={780}
      onClose={working ? undefined : onClose}
    >
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void submit('import');
        }}
        onKeyDown={(event) => {
          if (
            ((event.ctrlKey || event.metaKey) &&
              ['Enter', 's'].includes(event.key)) ||
            (event.shiftKey && event.key === 'Enter')
          )
            event.stopPropagation();
        }}
      >
        <label>
          CSV or text file
          <Input
            type="file"
            accept=".csv,.txt,.tsv,text/plain,text/csv,text/tab-separated-values"
            required
            disabled={Boolean(working)}
            onChange={(event) => {
              const selected = event.currentTarget.files?.[0];
              setFile(selected);
              setPreview(undefined);
              setError('');
              if (selected && !table) {
                setTable(
                  selected.name
                    .replace(/\.[^.]+$/, '')
                    .replace(/[^\p{L}\p{N}_]+/gu, '_')
                    .slice(0, 128)
                );
              }
            }}
          />
        </label>
        <div className={styles.fields}>
          <label>
            Delimiter
            <Select
              value={delimiter}
              disabled={Boolean(working)}
              onChange={(event) => {
                setDelimiter(event.currentTarget.value);
                setPreview(undefined);
              }}
            >
              <option value="">Auto-detect</option>
              <option value=",">Comma</option>
              <option value={'\t'}>Tab</option>
              <option value=";">Semicolon</option>
              <option value="|">Pipe</option>
              <option value="line">One column (one line per row)</option>
            </Select>
          </label>
          <label>
            Text qualifier
            <Select
              value={delimiter === 'line' ? 'none' : qualifier}
              disabled={Boolean(working) || delimiter === 'line'}
              onChange={(event) => {
                setQualifier(event.currentTarget.value);
                setPreview(undefined);
                setError('');
              }}
            >
              <option value={'"'}>Double quote (")</option>
              <option value="'">Single quote (')</option>
              <option value="none">None</option>
            </Select>
          </label>
          <label>
            New table name
            <Input
              value={table}
              required
              maxLength={128}
              disabled={Boolean(working)}
              onChange={(event) => setTable(event.currentTarget.value)}
            />
          </label>
        </div>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={header}
            disabled={Boolean(working)}
            onChange={(event) => {
              setHeader(event.currentTarget.checked);
              setPreview(undefined);
            }}
          />
          First row contains column names
        </label>
        <p className={styles.hint}>
          Creates a new table in dbo and stores all values as text. Up to 200
          MiB per file and 8 MiB per record.
        </p>
        {error && (
          <div role="alert">
            <ErrorBlock>{error}</ErrorBlock>
          </div>
        )}
        {preview && (
          <div>
            <p className={styles.hint} role="status">
              {preview.rowCount.toLocaleString()} rows ·{' '}
              {preview.columnCount.toLocaleString()} columns
              {preview.rows.length < preview.rowCount ||
              preview.columns.length < preview.columnCount
                ? ` (showing ${preview.rows.length} rows and ${preview.columns.length} columns)`
                : ''}
            </p>
            <div className={styles.preview}>
              <table aria-label="File preview">
                <thead>
                  <tr>
                    {preview.columns.map((column) => (
                      <th key={column} scope="col">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((value, index) => (
                        <td key={preview.columns[index]}>{value}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className={styles.actions}>
          <Button onClick={onClose} disabled={Boolean(working)}>
            Cancel
          </Button>
          <Button
            onClick={() => submit('preview')}
            disabled={!file || Boolean(working)}
          >
            {working === 'preview' ? 'Reading…' : 'Preview'}
          </Button>
          <Button
            htmlType="submit"
            variant="primary"
            disabled={!file || !table.trim() || Boolean(working)}
          >
            {working === 'import' ? 'Importing…' : 'Import'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
