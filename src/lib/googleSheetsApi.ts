export interface GoogleSheetTabInfo {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface GoogleSpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: GoogleSheetTabInfo[];
}

export interface SheetRowRecord {
  rowNumber: number;
  values: Record<string, string>;
  raw: string[];
}

export interface SheetReadResult {
  spreadsheetId: string;
  sheetName: string;
  headers: string[];
  rows: SheetRowRecord[];
}

/**
 * Accepts either a full Google Sheets URL or a bare spreadsheet ID and returns the clean ID.
 */
export function parseSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }
  const cleanId = trimmed.replace(/[^a-zA-Z0-9-_]/g, '');
  return cleanId.length >= 15 ? cleanId : '';
}

function escapeSheetNameForA1(sheetName: string): string {
  const escaped = sheetName.replace(/'/g, "''");
  return `'${escaped}'`;
}

export function columnIndexToLetter(zeroBasedIdx: number): string {
  let idx = zeroBasedIdx + 1;
  let letters = '';
  while (idx > 0) {
    const rem = (idx - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    idx = Math.floor((idx - 1) / 26);
  }
  return letters || 'A';
}

async function parseGoogleError(res: Response, fallback: string): Promise<string> {
  try {
    const json = await res.json();
    const msg = json?.error?.message;
    if (res.status === 401) {
      return 'Your Google Sheets session expired. Please click "Sign in with Google" to reconnect.';
    }
    if (res.status === 403) {
      return msg || 'Permission denied for this Google Sheet. Make sure your signed-in Google account has edit access.';
    }
    if (res.status === 404) {
      return 'Spreadsheet not found. Double-check the Google Sheet URL or ID.';
    }
    if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
  } catch {
    // ignore json parse errors
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string
): Promise<GoogleSpreadsheetMetadata> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,gridProperties)`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(await parseGoogleError(res, 'Failed to load spreadsheet metadata'));
  }

  const data = await res.json();
  const sheets: GoogleSheetTabInfo[] = Array.isArray(data.sheets)
    ? data.sheets.map(
        (s: {
          properties?: {
            sheetId?: number;
            title?: string;
            gridProperties?: { rowCount?: number; columnCount?: number };
          };
        }) => ({
          sheetId: Number(s.properties?.sheetId ?? 0),
          title: String(s.properties?.title ?? 'Sheet1'),
          rowCount: Number(s.properties?.gridProperties?.rowCount ?? 1000),
          columnCount: Number(s.properties?.gridProperties?.columnCount ?? 26),
        })
      )
    : [];

  return {
    spreadsheetId: String(data.spreadsheetId || spreadsheetId),
    title: String(data.properties?.title || 'Untitled Spreadsheet'),
    spreadsheetUrl:
      typeof data.spreadsheetUrl === 'string'
        ? data.spreadsheetUrl
        : `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheets,
  };
}

export async function createAgentSpreadsheet(
  title: string,
  tabName: string,
  headers: string[],
  accessToken: string
): Promise<GoogleSpreadsheetMetadata> {
  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: [
        {
          properties: {
            title: tabName,
          },
        },
      ],
    }),
  });

  if (!createRes.ok) {
    throw new Error(await parseGoogleError(createRes, 'Failed to create Google Sheet'));
  }

  const created = await createRes.json();
  const spreadsheetId = String(created.spreadsheetId);

  if (headers.length > 0) {
    const endCol = columnIndexToLetter(headers.length - 1);
    const range = `${escapeSheetNameForA1(tabName)}!A1:${endCol}1`;
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range,
          majorDimension: 'ROWS',
          values: [headers],
        }),
      }
    );
  }

  return fetchSpreadsheetMetadata(spreadsheetId, accessToken);
}

export async function readSheetRows(
  spreadsheetId: string,
  sheetName: string,
  accessToken: string
): Promise<SheetReadResult> {
  const range = escapeSheetNameForA1(sheetName);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(await parseGoogleError(res, 'Failed to read Google Sheet rows'));
  }

  const data = await res.json();
  const rawRows: unknown[][] = Array.isArray(data.values) ? data.values : [];
  if (rawRows.length === 0) {
    return {
      spreadsheetId,
      sheetName,
      headers: [],
      rows: [],
    };
  }

  const headers = rawRows[0].map((cell, idx) => {
    const str = String(cell ?? '').trim();
    return str || `Column_${idx + 1}`;
  });

  const rows: SheetRowRecord[] = [];
  for (let i = 1; i < rawRows.length; i++) {
    const raw = rawRows[i].map((c) => String(c ?? ''));
    const hasAnyValue = raw.some((v) => v.trim().length > 0);
    if (!hasAnyValue) continue;

    const record: Record<string, string> = {};
    headers.forEach((h, colIdx) => {
      record[h] = raw[colIdx] ?? '';
    });
    rows.push({
      rowNumber: i + 1,
      values: record,
      raw,
    });
  }

  return {
    spreadsheetId,
    sheetName,
    headers,
    rows,
  };
}

export async function appendSheetRow(
  spreadsheetId: string,
  sheetName: string,
  rowValues: string[],
  accessToken: string
): Promise<{ updatedRange: string }> {
  const range = `${escapeSheetNameForA1(sheetName)}!A1`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      values: [rowValues],
    }),
  });

  if (!res.ok) {
    throw new Error(await parseGoogleError(res, 'Failed to append row to Google Sheet'));
  }

  const data = await res.json();
  return {
    updatedRange: String(data?.updates?.updatedRange ?? range),
  };
}

export async function updateSheetCellByHeader(
  spreadsheetId: string,
  sheetName: string,
  headers: string[],
  rowNumber: number,
  updates: Record<string, string>,
  accessToken: string
): Promise<{ updatedCells: number }> {
  const dataEntries: { range: string; values: string[][] }[] = [];

  for (const [colName, value] of Object.entries(updates)) {
    const normalizedTarget = colName.trim().toLowerCase();
    const colIdx = headers.findIndex(
      (h) => h.trim().toLowerCase() === normalizedTarget
    );
    if (colIdx < 0) continue;
    const colLetter = columnIndexToLetter(colIdx);
    dataEntries.push({
      range: `${escapeSheetNameForA1(sheetName)}!${colLetter}${rowNumber}`,
      values: [[value]],
    });
  }

  if (dataEntries.length === 0) {
    return { updatedCells: 0 };
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values:batchUpdate`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: dataEntries,
    }),
  });

  if (!res.ok) {
    throw new Error(await parseGoogleError(res, 'Failed to update row in Google Sheet'));
  }

  const json = await res.json();
  return {
    updatedCells: Number(json?.totalUpdatedCells ?? dataEntries.length),
  };
}

/**
 * Replaces {{field}} placeholders using case-insensitive lookup against context values.
 */
export function interpolateTemplate(
  template: string,
  context: Record<string, string>
): string {
  if (!template) return '';
  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(context)) {
    lowerMap.set(k.trim().toLowerCase(), v);
  }
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, key: string) => {
    const exact = context[key];
    if (exact !== undefined) return exact;
    const folded = lowerMap.get(key.trim().toLowerCase());
    return folded !== undefined ? folded : '';
  });
}
