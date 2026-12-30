export default function saveDownload(
  blob: Blob,
  filenameHeader: string | null,
  fallbackName: string
) {
  const filename = filenameHeader?.match(/filename="([^"]+)"/)?.[1];
  const link = document.createElement('a');
  link.download = filename ? decodeURIComponent(filename) : fallbackName;
  const url = URL.createObjectURL(blob);
  link.href = url;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
