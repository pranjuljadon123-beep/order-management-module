/**
 * Bulk shipment upload. Container and carrier are required; cargo value,
 * currency and the consignee's WhatsApp and email are optional.
 */
export interface BulkShipmentRow {
  container: string;
  carrier: string;
  origin?: string;
  destination?: string;
  consignee?: string;
  cargoValue?: number;
  currency?: string;
  whatsapp?: string;
  email?: string;
}

const ALIASES: Record<keyof BulkShipmentRow, string[]> = {
  container: ['container', 'container_id', 'container_number', 'containerid', 'mbl', 'bl_number', 'b/l_number'],
  carrier: ['carrier', 'carrier_code', 'scac'],
  origin: ['origin', 'pol', 'origin_port'],
  destination: ['destination', 'pod', 'destination_port'],
  consignee: ['consignee', 'consignee_name'],
  cargoValue: ['cargo_value', 'value', 'cargovalue'],
  currency: ['currency'],
  whatsapp: ['consignee_whatsapp', 'whatsapp', 'phone'],
  email: ['consignee_email', 'email'],
};

export function parseShipmentCsv(text: string): { rows: BulkShipmentRow[]; errors: Array<{ row: number; message: string }> } {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { rows: [], errors: [{ row: 1, message: 'The file is empty.' }] };
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const indexOf = (key: keyof BulkShipmentRow) => header.findIndex((h) => ALIASES[key].includes(h));
  if (indexOf('container') < 0) return { rows: [], errors: [{ row: 1, message: 'Missing column: container.' }] };

  const rows: BulkShipmentRow[] = [];
  const errors: Array<{ row: number; message: string }> = [];
  lines.slice(1, 1001).forEach((line, i) => {
    const cells = line.split(',').map((c) => c.trim());
    const get = (key: keyof BulkShipmentRow) => { const idx = indexOf(key); return idx >= 0 ? cells[idx] ?? '' : ''; };
    const container = get('container').toUpperCase();
    if (!container) { errors.push({ row: i + 2, message: 'container is empty' }); return; }
    const value = Number(get('cargoValue').replace(/[$,\s]/g, ''));
    rows.push({
      container,
      carrier: (get('carrier') || container.slice(0, 4)).toLowerCase(),
      origin: get('origin') || undefined,
      destination: get('destination') || undefined,
      consignee: get('consignee') || undefined,
      cargoValue: Number.isFinite(value) && value > 0 ? value : undefined,
      currency: (get('currency') || 'USD').toUpperCase(),
      whatsapp: get('whatsapp') || undefined,
      email: get('email') || undefined,
    });
  });
  return { rows, errors };
}
