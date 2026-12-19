import { jsPDF } from 'jspdf';
import type { ComputedMeterRow, OrganizationProfile } from '../types/meter';
import {
  DEFAULT_TIER_TARIFF,
  formatNumber,
  formatRupiah,
} from './sheets';

const PAPER_WIDTH_MM = 80;
const MARGIN_X_MM = 5;
const CONTENT_WIDTH_MM = PAPER_WIDTH_MM - MARGIN_X_MM * 2;
const RIGHT_X_MM = PAPER_WIDTH_MM - MARGIN_X_MM;

function drawReceiptContent(
  doc: jsPDF,
  row: ComputedMeterRow,
  sourceTitle?: string,
  organizationName?: string,
  organizationProfile?: OrganizationProfile
): number {
  const tier1Rate = row.harga > 0 ? row.harga : DEFAULT_TIER_TARIFF.tier1Price;
  const tier2Rate =
    row.tier2Usage > 0
      ? Math.round(row.tier2Amount / row.tier2Usage)
      : DEFAULT_TIER_TARIFF.tier2Price;
  const fineBase =
    row.telatBulan <= 0
      ? 0
      : row.telatBulan === 1
      ? row.denda
      : Math.round(row.denda / (row.telatBulan + 1));

  const printedDate = new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());

  let y = 7;

  const drawDashedLine = (thick = false) => {
    doc.setFont('courier', thick ? 'bold' : 'normal');
    doc.setFontSize(8);
    doc.text(
      thick
        ? '======================================'
        : '- - - - - - - - - - - - - - - - - - -',
      PAPER_WIDTH_MM / 2,
      y,
      { align: 'center' }
    );
    y += 4;
  };

  const drawKeyValue = (label: string, value: string, bold = false) => {
    doc.setFont('courier', bold ? 'bold' : 'normal');
    doc.setFontSize(8.5);
    const maxValueWidth = 42;
    const wrapped = doc.splitTextToSize(value || '-', maxValueWidth) as string[];
    doc.text(label, MARGIN_X_MM, y);
    wrapped.forEach((line, idx) => {
      doc.text(line, RIGHT_X_MM, y + idx * 3.8, { align: 'right' });
    });
    y += Math.max(1, wrapped.length) * 3.8 + 0.6;
  };

  const orgHeading = (
    organizationProfile?.name ||
    organizationName ||
    sourceTitle ||
    'PENGELOLA AIR BERSIH'
  )
    .trim()
    .toUpperCase();
  const orgAddress = (organizationProfile?.address || '').trim();
  const orgAdminWa = (organizationProfile?.adminWa || '').trim();
  const orgChairperson = (organizationProfile?.chairpersonName || '').trim();
  const orgTreasurer = (organizationProfile?.treasurerName || '').trim();

  // Header
  doc.setTextColor(15, 23, 42);
  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  doc.text('PAMSIMAS DIGITAL', PAPER_WIDTH_MM / 2, y, { align: 'center' });
  y += 4.5;

  doc.setFontSize(9);
  const orgLines = doc.splitTextToSize(orgHeading, CONTENT_WIDTH_MM) as string[];
  orgLines.slice(0, 2).forEach((line) => {
    doc.text(line, PAPER_WIDTH_MM / 2, y, { align: 'center' });
    y += 3.8;
  });

  if (orgAddress) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    const addrLines = doc.splitTextToSize(orgAddress, CONTENT_WIDTH_MM) as string[];
    addrLines.slice(0, 3).forEach((line) => {
      doc.text(line, PAPER_WIDTH_MM / 2, y, { align: 'center' });
      y += 3.3;
    });
  }

  if (orgAdminWa) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(`WA Pengurus: ${orgAdminWa}`, PAPER_WIDTH_MM / 2, y, { align: 'center' });
    y += 3.4;
  }

  y += 0.6;
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    row.status === 'Lunas' ? 'BUKTI PEMBAYARAN AIR' : 'STRUK TAGIHAN AIR',
    PAPER_WIDTH_MM / 2,
    y,
    { align: 'center' }
  );
  y += 4;

  const trimmedSource = (sourceTitle || '').trim();
  const shouldShowSourceSubtitle =
    Boolean(trimmedSource) &&
    trimmedSource.toLowerCase() !== orgHeading.toLowerCase();

  if (shouldShowSourceSubtitle) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    const titleLines = doc.splitTextToSize(trimmedSource, CONTENT_WIDTH_MM) as string[];
    titleLines.slice(0, 2).forEach((line) => {
      doc.text(line, PAPER_WIDTH_MM / 2, y, { align: 'center' });
      y += 3.4;
    });
  }

  y += 1;
  drawDashedLine();

  // Customer info
  drawKeyValue('Periode', row.periode || 'Bulan Berjalan', true);
  drawKeyValue('No Meter', row.noMeter, true);
  drawKeyValue('Nama', row.nama || '-', true);
  drawKeyValue('Alamat', row.alamat || '-');

  y += 0.5;
  drawDashedLine();

  // Usage
  drawKeyValue('Meter Awal', `${formatNumber(row.meterAwal)} m3`);
  drawKeyValue(
    'Meter Akhir',
    row.meterAkhir === null ? 'Belum dicatat' : `${formatNumber(row.meterAkhir)} m3`
  );
  drawKeyValue('Pemakaian', `${formatNumber(row.pemakaian)} m3`, true);

  y += 0.5;
  drawDashedLine();

  // Billing lines
  if (row.pemakaian > 0) {
    drawKeyValue(
      `${formatNumber(row.tier1Usage)}m3 x ${formatNumber(tier1Rate)}`,
      formatRupiah(row.tier1Amount)
    );
    if (row.tier2Usage > 0) {
      drawKeyValue(
        `${formatNumber(row.tier2Usage)}m3 x ${formatNumber(tier2Rate)}`,
        formatRupiah(row.tier2Amount)
      );
    }
  } else {
    drawKeyValue('Pemakaian Air', 'Rp 0');
  }

  drawKeyValue('Biaya Admin', formatRupiah(row.biayaAdmin));
  drawKeyValue(
    `Denda${row.telatBulan > 0 ? ` (${row.telatBulan} bln)` : ''}`,
    formatRupiah(row.denda)
  );

  if (row.telatBulan >= 2 && fineBase > 0 && row.denda > 0) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      `(${formatNumber(row.telatBulan * fineBase)} + ${formatNumber(fineBase)})`,
      RIGHT_X_MM,
      y,
      { align: 'right' }
    );
    y += 3.6;
  } else if (row.telatBulan > 0 && row.denda === 0 && row.dendaBreakdown) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    const noteLines = doc.splitTextToSize(
      row.dendaBreakdown,
      CONTENT_WIDTH_MM
    ) as string[];
    noteLines.forEach((line) => {
      doc.text(line, RIGHT_X_MM, y, { align: 'right' });
      y += 3.4;
    });
  }

  y += 0.8;
  drawDashedLine(true);

  // Total & Status
  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.text('TOTAL BAYAR', MARGIN_X_MM, y);
  doc.text(formatRupiah(row.tagihan), RIGHT_X_MM, y, { align: 'right' });
  y += 5;

  doc.setFontSize(9);
  doc.text('STATUS', MARGIN_X_MM, y);
  doc.text(row.status === 'Lunas' ? 'SUDAH LUNAS' : 'BELUM LUNAS', RIGHT_X_MM, y, {
    align: 'right',
  });
  y += 4.5;

  drawDashedLine();

  // Footer
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.text(`Dicetak: ${printedDate}`, PAPER_WIDTH_MM / 2, y, { align: 'center' });
  y += 3.8;

  if (orgChairperson) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.8);
    doc.text(`Ketua: ${orgChairperson}`, PAPER_WIDTH_MM / 2, y, { align: 'center' });
    y += 3.6;
  }

  if (orgTreasurer) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.8);
    doc.text(`Bendahara: ${orgTreasurer}`, PAPER_WIDTH_MM / 2, y, { align: 'center' });
    y += 3.6;
  }

  if (orgAdminWa) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(`WA: ${orgAdminWa}`, PAPER_WIDTH_MM / 2, y, { align: 'center' });
    y += 3.6;
  }

  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  const footerMsg =
    row.status === 'Lunas'
      ? 'Terima kasih atas pembayaran Anda.'
      : 'Simpan struk ini sebagai bukti tagihan.';
  const footerLines = doc.splitTextToSize(footerMsg, CONTENT_WIDTH_MM) as string[];
  footerLines.forEach((line) => {
    doc.text(line, PAPER_WIDTH_MM / 2, y, { align: 'center' });
    y += 3.8;
  });

  return y + 5;
}

export function downloadThermal80mmReceiptPdf(
  row: ComputedMeterRow,
  sourceTitle?: string,
  organizationName?: string,
  organizationProfile?: OrganizationProfile
): void {
  // Pass 1: measure exact receipt height on 80mm thermal roll
  const measureDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [PAPER_WIDTH_MM, 297],
  });
  const requiredHeight = Math.max(
    95,
    Math.ceil(
      drawReceiptContent(measureDoc, row, sourceTitle, organizationName, organizationProfile)
    )
  );

  // Pass 2: render final 80mm thermal PDF with exact height
  const pdfDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [PAPER_WIDTH_MM, requiredHeight],
  });
  drawReceiptContent(pdfDoc, row, sourceTitle, organizationName, organizationProfile);

  const safeMeter = (row.noMeter || 'Struk').replace(/[^a-zA-Z0-9_-]+/g, '-');
  const safeName = (row.nama || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const fileName = safeName
    ? `Struk-${safeMeter}-${safeName}.pdf`
    : `Struk-${safeMeter}.pdf`;

  pdfDoc.save(fileName);
}
