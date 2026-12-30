const CARD_MATCH_KEYWORDS = [
  'sapphire reserve',
  'sapphire preferred',
  'sapphire',
  'freedom flex',
  'freedom unlimited',
  'freedom',
  'ink business preferred',
  'ink',
  'venture x',
  'venture',
  'savor',
  'quicksilver',
  'platinum',
  'blue cash preferred',
  'blue cash everyday',
  'blue cash',
  'amex gold',
  'gold',
  'double cash',
  'custom cash',
  'strata premier',
  'bilt',
  'apple card',
  'apple',
  'prime visa',
  'costco',
  'discover',
  'autograph',
  'active cash',
  'chase',
  'amex',
  'american express',
  'capital one',
  'citi',
  'wells fargo',
];

/**
 * Reconstruct clean line-by-line text from a PDF file entirely in browser memory.
 * Dynamically imports `unpdf` so zero PDF bytes load until the user drops a PDF.
 */
export async function extractTextFromPdfFile(file) {
  const { extractTextItems, getDocumentProxy } = await import('unpdf');
  const buffer = new Uint8Array(await file.arrayBuffer());
  const pdf = await getDocumentProxy(buffer);

  try {
    const { items } = await extractTextItems(pdf);
    const lines = [];

    for (const pageItems of items) {
      if (!Array.isArray(pageItems) || pageItems.length === 0) continue;

      // Group text fragments into horizontal rows by y-coordinate (within 3pt tolerance)
      const rows = [];
      for (const item of pageItems) {
        const text = String(item.str || '').trim();
        if (!text) continue;
        const y = Number(item.y) || 0;
        const x = Number(item.x) || 0;

        let targetRow = rows.find((r) => Math.abs(r.y - y) <= 3);
        if (!targetRow) {
          targetRow = { y, cells: [] };
          rows.push(targetRow);
        }
        targetRow.cells.push({ x, text });
      }

      // Top-to-bottom in PDF coordinates (higher y is higher on the page)
      rows.sort((a, b) => b.y - a.y);
      for (const row of rows) {
        row.cells.sort((a, b) => a.x - b.x);
        const line = row.cells.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
        if (line) lines.push(line);
      }
    }

    return lines.join('\n');
  } finally {
    await pdf.loadingTask?.destroy?.().catch(() => {});
  }
}

/**
 * Match a wallet card from a statement filename or extracted header text.
 */
export function detectCardMatchFromText(text = '', filename = '', cards = []) {
  if (!cards.length) return '';
  const sources = [
    String(filename || '').toLowerCase().replace(/[_-]+/g, ' '),
    String(text || '').slice(0, 1500).toLowerCase().replace(/[_-]+/g, ' '),
  ];

  for (const hay of sources) {
    if (!hay) continue;
    for (const card of cards) {
      const cname = String(card.name || '').toLowerCase();
      if (cname && hay.includes(cname)) return card.id;
    }
    for (const kw of CARD_MATCH_KEYWORDS) {
      if (!hay.includes(kw)) continue;
      const hit = cards.find((c) => `${c.name || ''} ${c.issuer || ''}`.toLowerCase().includes(kw));
      if (hit) return hit.id;
    }
  }

  return '';
}
