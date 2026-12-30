import { MenuItem, MenuLink } from '@reach/menu-button';
import DownloadIcon from 'mdi-react/DownloadIcon';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import useAppContext from '../utilities/use-app-context';
import { browserTabId } from '../utilities/browser-tab';
import { downloadCsv } from '../utilities/csv-download';
import downloadExcel from '../utilities/excel-download';
import CsvDownloadDialog from './CsvDownloadDialog';
import IconButton from './IconButton';
import IconMenu from './IconMenu';

type Ref = HTMLAnchorElement;

interface NavigationLinkProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
}

const NavigationLink = React.forwardRef<Ref, NavigationLinkProps>(
  (props, ref) => {
    return <Link {...props} innerRef={ref} />;
  }
);

function ExportButton({
  statementId,
  resultSet = 0,
  onSaveImageClick,
}: {
  statementId?: string;
  resultSet?: number;
  onSaveImageClick?: () => void;
}) {
  const { config } = useAppContext();
  const [showCsvOptions, setShowCsvOptions] = useState(false);
  const [excelPending, setExcelPending] = useState(false);

  if (!config || !statementId) {
    return null;
  }

  const { allowCsvDownload } = config;
  const suffix = `?${new URLSearchParams({
    resultSet: String(resultSet),
    _browserTab: browserTabId,
  })}`;
  const csvDialog = showCsvOptions && (
    <CsvDownloadDialog
      onClose={() => setShowCsvOptions(false)}
      onConfirm={(options) => {
        setShowCsvOptions(false);
        void downloadCsv(statementId, resultSet, options);
      }}
    />
  );

  if (!onSaveImageClick) {
    if (!allowCsvDownload) return null;
    return (
      <>
        <IconButton
          tooltip="Download CSV"
          aria-label="Download CSV"
          onClick={() => setShowCsvOptions(true)}
        >
          <DownloadIcon aria-hidden="true" />
        </IconButton>
        {csvDialog}
      </>
    );
  }

  const items = [
    <MenuItem key="png" onSelect={onSaveImageClick}>
      png
    </MenuItem>,
  ];

  if (allowCsvDownload) {
    items.push(
      <MenuItem key="csv" onSelect={() => setShowCsvOptions(true)}>
        Download CSV
      </MenuItem>
    );
    items.push(
      <MenuItem
        key="xlsx"
        disabled={excelPending}
        onSelect={async () => {
          setExcelPending(true);
          try {
            await downloadExcel(statementId, resultSet);
          } finally {
            setExcelPending(false);
          }
        }}
      >
        {excelPending ? 'Preparing Excel…' : 'Download Excel (.xlsx)'}
      </MenuItem>
    );
    items.push(
      <MenuLink
        key="json"
        as={NavigationLink}
        to={`/statement-results/${statementId}.json${suffix}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        json
      </MenuLink>
    );
  }

  return (
    <>
      <IconMenu icon={<DownloadIcon />} aria-label="Download results">
        {items}
      </IconMenu>
      {csvDialog}
    </>
  );
}

export default ExportButton;
