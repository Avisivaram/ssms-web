import React, { useState } from 'react';
import { CsvOptions } from '../utilities/csv-download';
import Button from './Button';
import Modal from './Modal';
import Select from './Select';

export default function CsvDownloadDialog({
  onClose,
  onConfirm,
  run = false,
}: {
  onClose: () => void;
  onConfirm: (options: CsvOptions) => void;
  run?: boolean;
}) {
  const [delimiter, setDelimiter] = useState(',');
  const [qualifier, setQualifier] = useState('auto');

  return (
    <Modal title="CSV download" width={420} visible onClose={onClose}>
      <form
        style={{ display: 'grid', gap: 12 }}
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm({ delimiter, qualifier });
        }}
      >
        <label>
          Delimiter
          <Select
            value={delimiter}
            onChange={(event) => setDelimiter(event.currentTarget.value)}
          >
            <option value=",">Comma (,)</option>
            <option value={'\t'}>Tab</option>
            <option value=";">Semicolon (;)</option>
            <option value="|">Pipe (|)</option>
          </Select>
        </label>
        <label>
          Text qualifier
          <Select
            value={qualifier}
            onChange={(event) => setQualifier(event.currentTarget.value)}
          >
            <option value="auto">Double quote when needed</option>
            <option value={'"'}>Double quote every field</option>
            <option value="'">Single quote every field</option>
          </Select>
        </label>
        <div>
          <Button variant="primary" htmlType="submit">
            {run ? 'Run and download' : 'Download CSV'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
