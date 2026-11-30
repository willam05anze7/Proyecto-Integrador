import type { ReportGroup } from "./reports.service";
import { makeZip } from "./zip";

const workbookNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationshipNamespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageNamespace = "http://schemas.openxmlformats.org/package/2006/relationships";
const contentNamespace = "http://schemas.openxmlformats.org/package/2006/content-types";

function escapeXml(text: string) {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

type Cell = string | number | undefined;

function writeCell(value: Cell) {
  if (typeof value === "number" && Number.isFinite(value)) return `<c><v>${value}</v></c>`;
  return `<c t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value ?? ""))}</t></is></c>`;
}

export function buildReportFile(groups: ReportGroup[], translate: (key: string) => string) {
  const rows: Cell[][] = [];
  for (const group of groups) {
    rows.push([translate(group.name)]);
    for (const item of group.rows) rows.push([translate(item.label), item.value, item.detail]);
    rows.push([]);
  }
  const cells = rows.map((row) => `<row>${row.map(writeCell).join("")}</row>`).join("");

  return makeZip({
    "[Content_Types].xml": `<Types xmlns="${contentNamespace}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageNamespace}"><Relationship Id="rId1" Type="${relationshipNamespace}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${workbookNamespace}" xmlns:r="${relationshipNamespace}"><sheets><sheet name="${escapeXml(translate("Reportes"))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageNamespace}"><Relationship Id="rId1" Type="${relationshipNamespace}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${workbookNamespace}"><sheetData>${cells}</sheetData></worksheet>`,
  });
}

export async function downloadReport(groups: ReportGroup[], translate: (key: string) => string) {
  const url = URL.createObjectURL(buildReportFile(groups, translate));
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "reportes.xlsx";
    link.click();
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 0); }
}
