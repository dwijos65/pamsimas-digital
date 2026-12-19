import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type {
  CashEntry,
  CashSettings,
  ComputedMeterRow,
  OrganizationProfile,
} from '../types/meter';
import { formatRupiah } from './sheets';

export interface CashEntryWithBalance extends CashEntry {
  runningBalance: number;
}

export interface CategoryTotal {
  category: string;
  total: number;
  count: number;
}

export interface CashPeriodSummary {
  periode: string;
  openingBalance: number;
  totalIncome: number;
  totalExpense: number;
  netChange: number;
  closingBalance: number;
  activeCount: number;
  voidCount: number;
  allTimeBalance: number;
  incomeByCategory: CategoryTotal[];
  expenseByCategory: CategoryTotal[];
  rows: CashEntryWithBalance[];
}

export function sortCashEntriesChronological(entries: CashEntry[]): CashEntry[] {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.receiptNo.localeCompare(b.receiptNo);
  });
}

export function computeCashPeriodSummary(params: {
  entries: CashEntry[];
  settings: CashSettings;
  activePeriode: string;
  periodesOrder: string[];
}): CashPeriodSummary {
  const { entries, settings, activePeriode, periodesOrder } = params;
  const baseOpening = Number.isFinite(settings.openingBalance)
    ? Math.round(settings.openingBalance)
    : 0;

  const sortedAll = sortCashEntriesChronological(entries);
  const activeIdx = periodesOrder.indexOf(activePeriode);

  // Determine which entries belong before activePeriode
  let priorNet = 0;
  let allTimeNet = 0;

  const currentEntries: CashEntry[] = [];
  for (const entry of sortedAll) {
    const signed = entry.type === 'income' ? entry.amount : -entry.amount;
    if (entry.status === 'active') {
      allTimeNet += signed;
    }

    if (entry.periode === activePeriode) {
      currentEntries.push(entry);
      continue;
    }

    if (entry.status !== 'active') continue;
    const entryIdx = periodesOrder.indexOf(entry.periode);
    if (activeIdx >= 0 && entryIdx >= 0) {
      if (entryIdx < activeIdx) {
        priorNet += signed;
      }
    } else if (entry.date < `${activePeriode}-01`) {
      priorNet += signed;
    }
  }

  const openingBalance = baseOpening + priorNet;
  let running = openingBalance;
  let totalIncome = 0;
  let totalExpense = 0;
  let activeCount = 0;
  let voidCount = 0;
  const incomeMap = new Map<string, { total: number; count: number }>();
  const expenseMap = new Map<string, { total: number; count: number }>();

  const rows: CashEntryWithBalance[] = currentEntries.map((entry) => {
    if (entry.status === 'active') {
      activeCount++;
      if (entry.type === 'income') {
        totalIncome += entry.amount;
        running += entry.amount;
        const prev = incomeMap.get(entry.category) || { total: 0, count: 0 };
        incomeMap.set(entry.category, {
          total: prev.total + entry.amount,
          count: prev.count + 1,
        });
      } else {
        totalExpense += entry.amount;
        running -= entry.amount;
        const prev = expenseMap.get(entry.category) || { total: 0, count: 0 };
        expenseMap.set(entry.category, {
          total: prev.total + entry.amount,
          count: prev.count + 1,
        });
      }
    } else {
      voidCount++;
    }
    return {
      ...entry,
      runningBalance: running,
    };
  });

  const incomeByCategory: CategoryTotal[] = Array.from(incomeMap.entries())
    .map(([category, v]) => ({ category, total: v.total, count: v.count }))
    .sort((a, b) => b.total - a.total);
  const expenseByCategory: CategoryTotal[] = Array.from(expenseMap.entries())
    .map(([category, v]) => ({ category, total: v.total, count: v.count }))
    .sort((a, b) => b.total - a.total);

  return {
    periode: activePeriode,
    openingBalance,
    totalIncome,
    totalExpense,
    netChange: totalIncome - totalExpense,
    closingBalance: openingBalance + totalIncome - totalExpense,
    activeCount,
    voidCount,
    allTimeBalance: baseOpening + allTimeNet,
    incomeByCategory,
    expenseByCategory,
    rows,
  };
}

export function formatIndonesianShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dateObj);
}

export function buildMonthlyCashReportWaMessage(params: {
  summary: CashPeriodSummary;
  orgProfile?: OrganizationProfile;
  sourceTitle?: string;
  unpaidCount: number;
  unpaidTotal: number;
}): string {
  const { summary, orgProfile, sourceTitle, unpaidCount, unpaidTotal } = params;
  const orgName = (orgProfile?.name || sourceTitle || 'PAMSIMAS Digital').trim();
  const orgAddr = (orgProfile?.address || '').trim();
  const orgWa = (orgProfile?.adminWa || '').trim();
  const orgChairperson = (orgProfile?.chairpersonName || '').trim();
  const orgTreasurer = (orgProfile?.treasurerName || '').trim();

  const lines: string[] = [
    `*LAPORAN KAS BULANAN - ${orgName.toUpperCase()}*`,
    `Periode: *${summary.periode}*`,
  ];
  if (orgAddr) lines.push(`Alamat: ${orgAddr}`);
  lines.push('');
  lines.push('*RINGKASAN SALDO KAS*');
  lines.push(`• Saldo Awal       : ${formatRupiah(summary.openingBalance)}`);
  lines.push(`• Total Pemasukan  : ${formatRupiah(summary.totalIncome)}`);
  lines.push(`• Total Pengeluaran: ${formatRupiah(summary.totalExpense)}`);
  lines.push(`• *Saldo Akhir     : ${formatRupiah(summary.closingBalance)}*`);
  lines.push('');

  if (summary.incomeByCategory.length > 0) {
    lines.push('*Rincian Pemasukan:*');
    for (const c of summary.incomeByCategory) {
      lines.push(`- ${c.category} (${c.count}x): ${formatRupiah(c.total)}`);
    }
    lines.push('');
  }

  if (summary.expenseByCategory.length > 0) {
    lines.push('*Rincian Pengeluaran:*');
    for (const c of summary.expenseByCategory) {
      lines.push(`- ${c.category} (${c.count}x): ${formatRupiah(c.total)}`);
    }
    lines.push('');
  }

  lines.push(
    `Piutang Belum Lunas: *${unpaidCount} pelanggan* (${formatRupiah(unpaidTotal)})`
  );
  lines.push('');
  if (orgChairperson) lines.push(`Mengetahui (Ketua): ${orgChairperson}`);
  lines.push(
    `Dicatat oleh: ${orgTreasurer ? `Bendahara ${orgTreasurer}` : 'Bendahara Paguyuban'}`
  );
  if (orgWa) lines.push(`WA Pengurus: ${orgWa}`);
  lines.push('Terima kasih atas perhatian dan kerja samanya.');
  return lines.join('\n');
}

export function buildOverdueReminderWaMessage(params: {
  row: ComputedMeterRow;
  orgProfile?: OrganizationProfile;
  sourceTitle?: string;
}): string {
  const { row, orgProfile, sourceTitle } = params;
  const orgName = (orgProfile?.name || sourceTitle || 'PAMSIMAS Digital').trim();
  const orgAddr = (orgProfile?.address || '').trim();
  const orgWa = (orgProfile?.adminWa || '').trim();
  const orgChairperson = (orgProfile?.chairpersonName || '').trim();
  const orgTreasurer = (orgProfile?.treasurerName || '').trim();

  const lines: string[] = [
    `Assalamu'alaikum / Salam sejahtera Bapak/Ibu *${row.nama || row.noMeter}*,`,
    '',
    `Kami dari pengurus *${orgName}* ingin mengingatkan tagihan air Anda yang masih *Belum Lunas*:`,
    `• No Meter   : ${row.noMeter}`,
    `• Periode    : ${row.periode}`,
    `• Pemakaian  : ${row.pemakaian} m³`,
  ];
  if (row.telatBulan > 0) {
    lines.push(`• Keterlambatan: ${row.telatBulan} bulan`);
  }
  if (row.denda > 0) {
    lines.push(`• Denda      : ${formatRupiah(row.denda)}`);
  }
  lines.push(`• *Total Tagihan: ${formatRupiah(row.tagihan)}*`);
  lines.push('');
  lines.push(
    'Mohon berkenan menyelesaikan pembayaran melalui Bendahara paguyuban. Abaikan pesan ini jika sudah membayar.'
  );
  if (orgChairperson) lines.push(`Ketua: ${orgChairperson}`);
  if (orgTreasurer) lines.push(`Bendahara: ${orgTreasurer}`);
  if (orgWa) lines.push(`Konfirmasi WA: ${orgWa}`);
  if (orgAddr) lines.push(`Alamat: ${orgAddr}`);
  lines.push('Terima kasih.');
  return lines.join('\n');
}

// --- 80mm Thermal PDF Cash Receipt ---

function drawCashReceiptThermal(
  doc: jsPDF,
  entry: CashEntry,
  orgProfile?: OrganizationProfile,
  sourceTitle?: string
): number {
  const w = 80;
  const mx = 5;
  const cw = w - mx * 2;
  const rx = w - mx;
  let y = 7;

  const drawDash = (thick = false) => {
    doc.setFont('courier', thick ? 'bold' : 'normal');
    doc.setFontSize(8);
    doc.text(
      thick
        ? '======================================'
        : '- - - - - - - - - - - - - - - - - - -',
      w / 2,
      y,
      { align: 'center' }
    );
    y += 4;
  };

  const drawKV = (label: string, value: string, bold = false) => {
    doc.setFont('courier', bold ? 'bold' : 'normal');
    doc.setFontSize(8.2);
    const wrapped = doc.splitTextToSize(value || '-', 42) as string[];
    doc.text(label, mx, y);
    wrapped.forEach((line, idx) => {
      doc.text(line, rx, y + idx * 3.7, { align: 'right' });
    });
    y += Math.max(1, wrapped.length) * 3.7 + 0.6;
  };

  const orgName = (orgProfile?.name || sourceTitle || 'PENGELOLA AIR BERSIH')
    .trim()
    .toUpperCase();
  const orgAddr = (orgProfile?.address || '').trim();
  const orgWa = (orgProfile?.adminWa || '').trim();
  const orgChairperson = (orgProfile?.chairpersonName || '').trim();
  const orgTreasurer = (orgProfile?.treasurerName || '').trim();

  doc.setTextColor(15, 23, 42);
  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.text('PAMSIMAS DIGITAL', w / 2, y, { align: 'center' });
  y += 4.3;

  doc.setFontSize(8.8);
  const orgLines = doc.splitTextToSize(orgName, cw) as string[];
  orgLines.slice(0, 2).forEach((l) => {
    doc.text(l, w / 2, y, { align: 'center' });
    y += 3.7;
  });

  if (orgAddr) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.4);
    (doc.splitTextToSize(orgAddr, cw) as string[]).slice(0, 2).forEach((l) => {
      doc.text(l, w / 2, y, { align: 'center' });
      y += 3.2;
    });
  }

  if (orgWa) {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.4);
    doc.text(`WA Pengurus: ${orgWa}`, w / 2, y, { align: 'center' });
    y += 3.4;
  }

  y += 0.6;
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.8);
  doc.text(
    entry.type === 'income' ? 'KWITANSI KAS MASUK' : 'BUKTI KAS KELUAR',
    w / 2,
    y,
    { align: 'center' }
  );
  y += 4;
  drawDash();

  drawKV('No Kwitansi', entry.receiptNo, true);
  drawKV('Tanggal', formatIndonesianShortDate(entry.date), true);
  drawKV('Periode', entry.periode);
  drawKV('Kategori', entry.category);
  drawKV('Metode', entry.method);
  if (entry.counterparty) {
    drawKV(entry.type === 'income' ? 'Dari' : 'Kepada', entry.counterparty);
  }
  drawKV('Status', entry.status === 'void' ? 'DIBATALKAN' : 'SAH / AKTIF', true);

  y += 0.4;
  drawDash();

  doc.setFont('courier', 'bold');
  doc.setFontSize(7.8);
  doc.text('Keterangan:', mx, y);
  y += 3.5;
  doc.setFont('courier', 'normal');
  const descLines = doc.splitTextToSize(entry.description || '-', cw) as string[];
  descLines.slice(0, 5).forEach((l) => {
    doc.text(l, mx, y);
    y += 3.5;
  });

  if (entry.status === 'void' && entry.voidReason) {
    y += 0.5;
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    const vLines = doc.splitTextToSize(`Alasan Batal: ${entry.voidReason}`, cw) as string[];
    vLines.forEach((l) => {
      doc.text(l, mx, y);
      y += 3.3;
    });
  }

  y += 0.8;
  drawDash(true);

  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.text('NOMINAL', mx, y);
  doc.text(formatRupiah(entry.amount), rx, y, { align: 'right' });
  y += 5;

  drawDash();

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.4);
  doc.text(
    `Dicatat: ${entry.recordedBy || orgTreasurer || 'Pengurus'}`,
    w / 2,
    y,
    { align: 'center' }
  );
  y += 3.6;

  if (orgChairperson) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.6);
    doc.text(`Ketua: ${orgChairperson}`, w / 2, y, { align: 'center' });
    y += 3.6;
  }

  if (orgTreasurer) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.6);
    doc.text(`Bendahara: ${orgTreasurer}`, w / 2, y, { align: 'center' });
    y += 3.6;
  }

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.3);
  doc.text('Simpan sebagai bukti transaksi resmi.', w / 2, y, { align: 'center' });
  return y + 6;
}

export function downloadCashReceiptPdf(
  entry: CashEntry,
  orgProfile?: OrganizationProfile,
  sourceTitle?: string
): void {
  const measure = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [80, 297] });
  const h = Math.max(
    90,
    Math.ceil(drawCashReceiptThermal(measure, entry, orgProfile, sourceTitle))
  );
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [80, h] });
  drawCashReceiptThermal(pdf, entry, orgProfile, sourceTitle);
  const safeReceipt = (entry.receiptNo || 'Kwitansi').replace(/[^a-zA-Z0-9_-]+/g, '-');
  pdf.save(`Kwitansi-${safeReceipt}.pdf`);
}

// --- A4 Official Monthly Cash Report PDF ---

export function downloadMonthlyCashReportPdf(params: {
  summary: CashPeriodSummary;
  orgProfile?: OrganizationProfile;
  sourceTitle?: string;
  unpaidCount: number;
  unpaidTotal: number;
}): void {
  const { summary, orgProfile, sourceTitle, unpaidCount, unpaidTotal } = params;
  const orgName = (orgProfile?.name || sourceTitle || 'PAMSIMAS Digital').trim();
  const orgAddr = (orgProfile?.address || '').trim();
  const orgWa = (orgProfile?.adminWa || '').trim();
  const orgChairperson = (orgProfile?.chairpersonName || '').trim();
  const orgTreasurer = (orgProfile?.treasurerName || 'Bendahara Paguyuban').trim();

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const ml = 14;
  const mr = 14;
  const cw = pageW - ml - mr;
  let y = 16;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 18) {
      doc.addPage();
      y = 16;
    }
  };

  // Header
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('LAPORAN KAS BULANAN PAGUYUBAN AIR', pageW / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(11);
  doc.setTextColor(29, 78, 216);
  doc.text(orgName.toUpperCase(), pageW / 2, y, { align: 'center' });
  y += 5;

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const subParts = [orgAddr, orgWa ? `WA Pengurus: ${orgWa}` : ''].filter(Boolean);
  if (subParts.length > 0) {
    doc.text(subParts.join(' · '), pageW / 2, y, { align: 'center' });
    y += 4.5;
  }
  doc.text(`Periode Laporan: ${summary.periode}`, pageW / 2, y, { align: 'center' });
  y += 4;

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(ml, y, pageW - mr, y);
  y += 6;

  // 4 Summary Boxes
  const boxW = (cw - 9) / 4;
  const kpis = [
    { label: 'Saldo Awal', value: formatRupiah(summary.openingBalance), color: [15, 23, 42] },
    { label: 'Total Pemasukan', value: formatRupiah(summary.totalIncome), color: [4, 120, 87] },
    { label: 'Total Pengeluaran', value: formatRupiah(summary.totalExpense), color: [185, 28, 28] },
    { label: 'Saldo Akhir', value: formatRupiah(summary.closingBalance), color: [29, 78, 216] },
  ];
  kpis.forEach((k, idx) => {
    const x = ml + idx * (boxW + 3);
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, y, boxW, 17, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(k.label, x + 3, y + 5.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(k.color[0], k.color[1], k.color[2]);
    doc.text(k.value, x + 3, y + 12.2);
  });
  y += 21;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Transaksi aktif: ${summary.activeCount} · Dibatalkan (void): ${summary.voidCount} · Tagihan belum lunas: ${unpaidCount} pelanggan (${formatRupiah(unpaidTotal)})`,
    ml,
    y
  );
  y += 7;

  // Category Recap side by side
  if (summary.incomeByCategory.length > 0 || summary.expenseByCategory.length > 0) {
    const halfW = (cw - 6) / 2;
    const drawCatTable = (
      title: string,
      items: CategoryTotal[],
      startX: number,
      startY: number
    ): number => {
      let cy = startY;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      doc.text(title, startX, cy);
      cy += 3.5;
      doc.setDrawColor(203, 213, 225);
      doc.line(startX, cy, startX + halfW, cy);
      cy += 4.2;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      if (items.length === 0) {
        doc.setTextColor(148, 163, 184);
        doc.text('Belum ada transaksi.', startX, cy);
        return cy + 4;
      }
      for (const item of items) {
        doc.setTextColor(30, 41, 59);
        doc.text(`${item.category} (${item.count}x)`, startX, cy);
        doc.text(formatRupiah(item.total), startX + halfW, cy, { align: 'right' });
        cy += 4.2;
      }
      return cy;
    };
    const leftEnd = drawCatTable('Rekap Pemasukan per Kategori', summary.incomeByCategory, ml, y);
    const rightEnd = drawCatTable(
      'Rekap Pengeluaran per Kategori',
      summary.expenseByCategory,
      ml + halfW + 6,
      y
    );
    y = Math.max(leftEnd, rightEnd) + 5;
  }

  // Transaction Ledger Table
  ensureSpace(20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Rincian Buku Kas Harian', ml, y);
  y += 4;

  const cols = [
    { label: 'Tanggal', w: 20, align: 'left' as const },
    { label: 'Kwitansi', w: 26, align: 'left' as const },
    { label: 'Keterangan', w: 56, align: 'left' as const },
    { label: 'Kategori', w: 26, align: 'left' as const },
    { label: 'Masuk', w: 20, align: 'right' as const },
    { label: 'Keluar', w: 18, align: 'right' as const },
    { label: 'Saldo', w: 16, align: 'right' as const },
  ];

  const drawTableHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(ml, y, cw, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(51, 65, 85);
    let cx = ml;
    for (const c of cols) {
      const tx = c.align === 'right' ? cx + c.w - 1.5 : cx + 1.5;
      doc.text(c.label, tx, y + 4.6, { align: c.align });
      cx += c.w;
    }
    y += 7;
  };

  drawTableHeader();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.9);

  if (summary.rows.length === 0) {
    doc.setTextColor(148, 163, 184);
    doc.text('Belum ada transaksi kas pada periode ini.', ml + 2, y + 6);
    y += 10;
  } else {
    for (const row of summary.rows) {
      const descText =
        row.status === 'void' ? `[BATAL] ${row.description}` : row.description;
      const wrappedDesc = doc.splitTextToSize(descText || '-', cols[2].w - 3) as string[];
      const rowH = Math.max(5.8, wrappedDesc.slice(0, 2).length * 3.4 + 2.2);
      if (y + rowH > pageH - 22) {
        doc.addPage();
        y = 16;
        drawTableHeader();
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.9);
      }

      doc.setDrawColor(226, 232, 240);
      doc.line(ml, y + rowH, pageW - mr, y + rowH);
      doc.setTextColor(row.status === 'void' ? 148 : 30, row.status === 'void' ? 163 : 41, row.status === 'void' ? 184 : 59);

      let cx = ml;
      doc.text(row.date.slice(5), cx + 1.5, y + 4);
      cx += cols[0].w;
      doc.text(row.receiptNo, cx + 1.5, y + 4);
      cx += cols[1].w;
      wrappedDesc.slice(0, 2).forEach((line, idx) => {
        doc.text(line, cx + 1.5, y + 3.8 + idx * 3.2);
      });
      cx += cols[2].w;
      doc.text(row.category.slice(0, 18), cx + 1.5, y + 4);
      cx += cols[3].w;
      doc.text(
        row.type === 'income' ? formatRupiah(row.amount).replace('Rp ', '') : '-',
        cx + cols[4].w - 1.5,
        y + 4,
        { align: 'right' }
      );
      cx += cols[4].w;
      doc.text(
        row.type === 'expense' ? formatRupiah(row.amount).replace('Rp ', '') : '-',
        cx + cols[5].w - 1.5,
        y + 4,
        { align: 'right' }
      );
      cx += cols[5].w;
      doc.text(
        formatRupiah(row.runningBalance).replace('Rp ', ''),
        cx + cols[6].w - 1.5,
        y + 4,
        { align: 'right' }
      );

      y += rowH;
    }
  }

  // Signature block
  ensureSpace(34);
  y += 10;
  const printedAt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(
    new Date()
  );
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(`Dicetak tanggal: ${printedAt}`, pageW - mr, y, { align: 'right' });
  y += 7;
  doc.text('Mengetahui,', ml + 22, y, { align: 'center' });
  doc.text('Dibuat oleh,', pageW - mr - 28, y, { align: 'center' });
  y += 4.5;
  doc.setFont('helvetica', 'bold');
  doc.text('Ketua Paguyuban', ml + 22, y, { align: 'center' });
  doc.text('Bendahara', pageW - mr - 28, y, { align: 'center' });
  y += 16;
  doc.text(
    orgChairperson ? `( ${orgChairperson} )` : '( ................................ )',
    ml + 22,
    y,
    { align: 'center' }
  );
  doc.text(`( ${orgTreasurer} )`, pageW - mr - 28, y, { align: 'center' });

  const safePeriod = summary.periode.replace(/[^a-zA-Z0-9_-]+/g, '-');
  doc.save(`Laporan-Kas-${safePeriod}.pdf`);
}

// --- Excel (.xlsx) Export with 3 Sheets ---

export function exportCashReportExcel(params: {
  summary: CashPeriodSummary;
  orgProfile?: OrganizationProfile;
  sourceTitle?: string;
  unpaidRows: ComputedMeterRow[];
}): void {
  const { summary, orgProfile, sourceTitle, unpaidRows } = params;
  const orgName = (orgProfile?.name || sourceTitle || 'PAMSIMAS Digital').trim();
  const wb = XLSX.utils.book_new();

  // Sheet 1: Buku Kas Harian
  const ledgerData: (string | number)[][] = [
    [`LAPORAN KAS HARIAN - ${orgName}`],
    [`Periode: ${summary.periode}`, '', '', '', `Alamat: ${orgProfile?.address || '-'}`],
    [`Ketua: ${orgProfile?.chairpersonName || '-'}`, '', '', '', `WA Pengurus: ${orgProfile?.adminWa || '-'}`],
    [`Bendahara: ${orgProfile?.treasurerName || '-'}`, '', '', '', ''],
    [],
    ['Saldo Awal', summary.openingBalance, 'Total Pemasukan', summary.totalIncome, 'Total Pengeluaran', summary.totalExpense, 'Saldo Akhir', summary.closingBalance],
    [],
    ['Tanggal', 'No Kwitansi', 'Jenis', 'Kategori', 'Keterangan', 'Pihak / Warga', 'Metode', 'Pemasukan (Rp)', 'Pengeluaran (Rp)', 'Saldo (Rp)', 'Status', 'Alasan Batal', 'Dicatat Oleh'],
  ];
  for (const row of summary.rows) {
    ledgerData.push([
      row.date,
      row.receiptNo,
      row.type === 'income' ? 'Pemasukan' : 'Pengeluaran',
      row.category,
      row.description,
      row.counterparty,
      row.method,
      row.type === 'income' ? row.amount : 0,
      row.type === 'expense' ? row.amount : 0,
      row.runningBalance,
      row.status === 'void' ? 'DIBATALKAN' : 'AKTIF',
      row.voidReason,
      row.recordedBy,
    ]);
  }
  const wsLedger = XLSX.utils.aoa_to_sheet(ledgerData);
  wsLedger['!cols'] = [
    { wch: 12 }, { wch: 16 }, { wch: 13 }, { wch: 22 }, { wch: 36 },
    { wch: 20 }, { wch: 10 }, { wch: 15 }, { wch: 15 }, { wch: 15 },
    { wch: 12 }, { wch: 24 }, { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsLedger, 'Buku Kas Harian');

  // Sheet 2: Rekap Kategori
  const catData: (string | number)[][] = [
    [`REKAP KATEGORI KAS - ${summary.periode}`],
    [],
    ['Jenis', 'Kategori', 'Jumlah Transaksi', 'Total (Rp)'],
  ];
  for (const c of summary.incomeByCategory) {
    catData.push(['Pemasukan', c.category, c.count, c.total]);
  }
  for (const c of summary.expenseByCategory) {
    catData.push(['Pengeluaran', c.category, c.count, c.total]);
  }
  const wsCat = XLSX.utils.aoa_to_sheet(catData);
  wsCat['!cols'] = [{ wch: 15 }, { wch: 28 }, { wch: 18 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsCat, 'Rekap Kategori');

  // Sheet 3: Daftar Tunggakan
  const unpaidData: (string | number)[][] = [
    [`DAFTAR TAGIHAN BELUM LUNAS - ${summary.periode}`],
    [],
    ['No Meter', 'Nama Pelanggan', 'Alamat', 'No WA', 'Pemakaian (m³)', 'Telat (Bln)', 'Denda (Rp)', 'Total Tagihan (Rp)', 'Periode'],
  ];
  for (const r of unpaidRows) {
    unpaidData.push([
      r.noMeter,
      r.nama,
      r.alamat,
      r.noWa,
      r.pemakaian,
      r.telatBulan,
      r.denda,
      r.tagihan,
      r.periode,
    ]);
  }
  const wsUnpaid = XLSX.utils.aoa_to_sheet(unpaidData);
  wsUnpaid['!cols'] = [
    { wch: 14 }, { wch: 24 }, { wch: 26 }, { wch: 16 },
    { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 18 }, { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsUnpaid, 'Daftar Tunggakan');

  const safePeriod = summary.periode.replace(/[^a-zA-Z0-9_-]+/g, '-');
  XLSX.writeFile(wb, `Buku-Kas-${safePeriod}.xlsx`);
}
