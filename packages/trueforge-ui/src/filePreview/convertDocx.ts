/**
 * Converts a .docx file to an HTML fragment. Layout is approximate: Word styles map to plain HTML.
 * Rejects when the file is not a valid document. mammoth loads on first use so chats without Word files never download it.
 */
export async function convertDocx(blob: Blob): Promise<string> {
  const { default: mammoth } = await import('mammoth');
  const result = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
  return result.value;
}
