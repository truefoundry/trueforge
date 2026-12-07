export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const megabytes = bytes / (1024 * 1024);
  if (megabytes < 1) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${megabytes.toFixed(2)} MB`;
}
