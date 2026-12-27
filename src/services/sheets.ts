import * as XLSX from 'xlsx';
import type {
  AdminFeeConfig,
  ColumnMapping,
  ComputedMeterRow,
  FineConfig,
  FineStartTiming,
  MeterRecord,
  OrganizationProfile,
  PaymentStatus,
  SandboxDataset,
  SheetMetadata,
  TierTariffConfig,
} from '../types/meter';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export const DEFAULT_TIER_TARIFF: TierTariffConfig = {
  tier1Limit: 30,
  tier1Price: 1500,
  tier2Price: 2000,
};

export const DEFAULT_FINE_CONFIG: FineConfig = {
  baseFine: 2500,
};

export const DEFAULT_ADMIN_FEE_CONFIG: AdminFeeConfig = {
  monthlyAdminFee: 5000,
};

export const STANDARD_HEADERS = [
  'No',
  'No Meter',
  'Nama Pelanggan',
  'Alamat / RT-RW',
  'Meter Awal',
  'Meter Akhir',
  'Pemakaian (m3)',
  'Harga / m3',
  'Tagihan Air (Rp)',
  'Telat (Bulan)',
  'Denda (Rp)',
  'Total Bayar (Rp)',
  'Status Bayar',
  'Periode',
  'No WA / HP',
];

export const DEFAULT_MAPPING: ColumnMapping = {
  noCol: 0,
  noMeterCol: 1,
  namaCol: 2,
  alamatCol: 3,
  meterAwalCol: 4,
  meterAkhirCol: 5,
  pemakaianCol: 6,
  hargaCol: 7,
  tagihanCol: 8,
  telatCol: 9,
  dendaCol: 10,
  totalBayarCol: 11,
  statusCol: 12,
  periodeCol: 13,
  noWaCol: 14,
};

export class SheetsApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function columnIndexToLetter(colIndex: number): string {
  let index = colIndex;
  let letter = '';
  while (index >= 0) {
    letter = String.fromCharCode((index % 26) + 65) + letter;
    index = Math.floor(index / 26) - 1;
  }
  return letter;
}

export function formatRupiah(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(value));
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('id-ID').format(value);
}

export function formatThousandInput(raw: string | number, allowNegative = false): string {
  const str = String(raw ?? '');
  const isNegative = allowNegative && str.trimStart().startsWith('-');
  const digitsOnly = str.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digitsOnly) {
    return isNegative ? '-' : '';
  }
  const formatted = new Intl.NumberFormat('id-ID').format(Number(digitsOnly));
  return isNegative ? `-${formatted}` : formatted;
}

export function parseThousandInput(raw: string, allowNegative = false): number {
  const str = String(raw ?? '');
  const isNegative = allowNegative && str.trimStart().startsWith('-');
  const digitsOnly = str.replace(/\D/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number(digitsOnly);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative ? -parsed : parsed;
}

export function normalizeWaPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8')) {
    return `62${digits}`;
  }
  return digits;
}

export function buildWaShareUrl(message: string, phone?: string): string {
  const normalizedPhone = phone ? normalizeWaPhone(phone) : '';
  const encodedText = encodeURIComponent(message);
  if (normalizedPhone) {
    return `https://wa.me/${normalizedPhone}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

export function formatTieredTariffInline(
  row: Pick<
    ComputedMeterRow,
    'pemakaian' | 'harga' | 'tier1Usage' | 'tier1Amount' | 'tier2Usage' | 'tier2Amount'
  >,
  fallbackTier2Price = DEFAULT_TIER_TARIFF.tier2Price
): string {
  if (row.pemakaian <= 0) {
    return '0 m³ = Rp 0';
  }
  const tier1Rate = row.harga > 0 ? row.harga : DEFAULT_TIER_TARIFF.tier1Price;
  const tier2Rate =
    row.tier2Usage > 0
      ? Math.round(row.tier2Amount / row.tier2Usage)
      : fallbackTier2Price;

  const part1 = `${formatNumber(row.tier1Usage)} m³ × ${formatNumber(tier1Rate)} = ${formatNumber(
    row.tier1Amount
  )}`;
  if (row.tier2Usage > 0) {
    const part2 = `${formatNumber(row.tier2Usage)} m³ × ${formatNumber(tier2Rate)} = ${formatNumber(
      row.tier2Amount
    )}`;
    return `${part1} dan ${part2}`;
  }
  return part1;
}

export function buildCustomerWaMessage(
  row: ComputedMeterRow,
  organizationName?: string,
  organizationProfile?: OrganizationProfile
): string {
  const orgLabel = (organizationProfile?.name || organizationName || '').trim();
  const orgAddress = (organizationProfile?.address || '').trim();
  const orgAdminWa = (organizationProfile?.adminWa || '').trim();
  const orgChairperson = (organizationProfile?.chairpersonName || '').trim();
  const orgTreasurer = (organizationProfile?.treasurerName || '').trim();
  const orgHeaderLines: string[] = [
    ...(orgAddress ? [`Alamat   : ${orgAddress}`] : []),
    ...(orgAdminWa ? [`WA Pengurus: ${orgAdminWa}`] : []),
    ...(orgChairperson ? [`Ketua    : ${orgChairperson}`] : []),
    ...(orgTreasurer ? [`Bendahara: ${orgTreasurer}`] : []),
  ];
  const periodeText = row.periode || 'Bulan Berjalan';
  const meterAkhirText =
    row.meterAkhir === null ? 'Belum dicatat' : `${formatNumber(row.meterAkhir)} m³`;

  const tier1Rate = row.harga > 0 ? row.harga : DEFAULT_TIER_TARIFF.tier1Price;
  const tier2Rate =
    row.tier2Usage > 0
      ? Math.round(row.tier2Amount / row.tier2Usage)
      : DEFAULT_TIER_TARIFF.tier2Price;

  const tariffDetailLines: string[] =
    row.pemakaian > 0
      ? [
          `Rincian Tarif:`,
          `• ${formatNumber(row.tier1Usage)} m³ × ${formatNumber(tier1Rate)} = ${formatNumber(
            row.tier1Amount
          )}`,
          ...(row.tier2Usage > 0
            ? [
                `• ${formatNumber(row.tier2Usage)} m³ × ${formatNumber(tier2Rate)} = ${formatNumber(
                  row.tier2Amount
                )}`,
              ]
            : []),
        ]
      : [];

  const fineBase =
    row.telatBulan <= 0
      ? 0
      : row.telatBulan === 1
      ? row.denda
      : Math.round(row.denda / (row.telatBulan + 1));
  const fineDetailText =
    row.telatBulan >= 2 && fineBase > 0
      ? ` (${formatNumber(row.telatBulan * fineBase)} + ${formatNumber(fineBase)})`
      : '';

  if (row.status === 'Lunas') {
    return [
      orgLabel
        ? `*BUKTI PEMBAYARAN AIR - ${orgLabel.toUpperCase()}*`
        : `*BUKTI PEMBAYARAN AIR*`,
      ...orgHeaderLines,
      `Periode: ${periodeText}`,
      `--------------------------------`,
      `No Meter : ${row.noMeter}`,
      `Nama     : ${row.nama || '-'}`,
      `Alamat   : ${row.alamat || '-'}`,
      `Meter    : ${formatNumber(row.meterAwal)} → ${meterAkhirText}`,
      `Pemakaian: ${formatNumber(row.pemakaian)} m³`,
      ...tariffDetailLines,
      `Tagihan Air: ${formatRupiah(row.tagihanAir)}`,
      `Biaya Admin: ${formatRupiah(row.biayaAdmin)}`,
      ...(row.denda > 0
        ? [`Denda (${row.telatBulan} bln${fineDetailText}): ${formatRupiah(row.denda)}`]
        : []),
      `*Total Dibayar: ${formatRupiah(row.tagihan)}*`,
      `Status   : *SUDAH LUNAS*`,
      ``,
      `Terima kasih atas pembayaran tagihan air Anda.`,
      ...(orgTreasurer ? [`Bendahara: ${orgTreasurer}`] : []),
      ...(orgAdminWa ? [`Info/Kontak Pengurus: ${orgAdminWa}`] : []),
    ].join('\n');
  }

  return [
    orgLabel ? `*TAGIHAN AIR - ${orgLabel.toUpperCase()}*` : `*TAGIHAN AIR*`,
    ...orgHeaderLines,
    `Periode: ${periodeText}`,
    `--------------------------------`,
    `No Meter : ${row.noMeter}`,
    `Nama     : ${row.nama || '-'}`,
    `Alamat   : ${row.alamat || '-'}`,
    `Meter Awal : ${formatNumber(row.meterAwal)} m³`,
    `Meter Akhir: ${meterAkhirText}`,
    `Pemakaian  : ${formatNumber(row.pemakaian)} m³${
      row.meterAkhir === null ? ' (Belum dicatat)' : ''
    }`,
    ...tariffDetailLines,
    `Tagihan Air: ${formatRupiah(row.tagihanAir)}`,
    `Biaya Admin: ${formatRupiah(row.biayaAdmin)}${
      row.meterAkhir === null ? ' (Belum dicatat)' : ''
    }`,
    ...(row.denda > 0
      ? [`Denda Telat (${row.telatBulan} bln${fineDetailText}): ${formatRupiah(row.denda)}`]
      : [`Denda: Rp 0`]),
    `*TOTAL TAGIHAN: ${formatRupiah(row.tagihan)}*`,
    `Status   : *BELUM LUNAS*`,
    ``,
    `Mohon segera melakukan pembayaran ke pengurus ${orgLabel || 'air bersih'}${
      orgTreasurer ? ` (Bendahara: ${orgTreasurer})` : ''
    }. Terima kasih.`,
    ...(orgAdminWa ? [`Info/Konfirmasi WA: ${orgAdminWa}`] : []),
  ].join('\n');
}

export function buildReportWaMessage(
  rows: ComputedMeterRow[],
  filterType: 'summary' | 'unpaid' | 'paid',
  sheetTitle: string,
  organizationName?: string,
  organizationProfile?: OrganizationProfile
): string {
  const periode = rows.find((r) => r.periode)?.periode || getCurrentIndonesianPeriode();
  const recorded = rows.filter((r) => r.isRecorded && !r.hasError);
  const paidRows = rows.filter((r) => r.status === 'Lunas');
  const unpaidRows = rows.filter((r) => r.status === 'Belum Lunas' && (r.isRecorded || r.denda > 0));

  const totalUsage = recorded.reduce((acc, r) => acc + r.pemakaian, 0);
  const totalTier1Usage = recorded.reduce((acc, r) => acc + r.tier1Usage, 0);
  const totalTier1Amount = recorded.reduce((acc, r) => acc + r.tier1Amount, 0);
  const totalTier2Usage = recorded.reduce((acc, r) => acc + r.tier2Usage, 0);
  const totalTier2Amount = recorded.reduce((acc, r) => acc + r.tier2Amount, 0);
  const totalAdminAll = rows.reduce((acc, r) => acc + (r.hasError ? 0 : r.biayaAdmin), 0);
  const totalFineAll = rows.reduce((acc, r) => acc + (r.hasError ? 0 : r.denda), 0);
  const totalBillAll = rows.reduce((acc, r) => acc + (r.hasError ? 0 : r.tagihan), 0);
  const totalPaidAmount = paidRows.reduce((acc, r) => acc + (r.hasError ? 0 : r.tagihan), 0);
  const totalUnpaidAmount = unpaidRows.reduce((acc, r) => acc + (r.hasError ? 0 : r.tagihan), 0);

  const orgLabel = (organizationProfile?.name || organizationName || sheetTitle || '').trim();
  const orgAddress = (organizationProfile?.address || '').trim();
  const orgAdminWa = (organizationProfile?.adminWa || '').trim();
  const orgChairperson = (organizationProfile?.chairpersonName || '').trim();
  const orgTreasurer = (organizationProfile?.treasurerName || '').trim();
  const orgFooterLines: string[] = [
    ...(orgChairperson || orgTreasurer || orgAdminWa ? [``] : []),
    ...(orgChairperson ? [`Ketua    : ${orgChairperson}`] : []),
    ...(orgTreasurer ? [`Bendahara: ${orgTreasurer}`] : []),
    ...(orgAdminWa ? [`WA Pengurus: ${orgAdminWa}`] : []),
  ];
  const headerLines = [
    orgLabel
      ? `*LAPORAN TAGIHAN AIR - ${orgLabel.toUpperCase()}*`
      : `*LAPORAN TAGIHAN AIR*`,
    ...(orgAddress ? [`Alamat   : ${orgAddress}`] : []),
    ...(orgAdminWa ? [`WA Pengurus: ${orgAdminWa}`] : []),
    ...(orgChairperson ? [`Ketua    : ${orgChairperson}`] : []),
    ...(orgTreasurer ? [`Bendahara: ${orgTreasurer}`] : []),
    `Sumber: ${sheetTitle}`,
    `Periode: ${periode}`,
    `--------------------------------`,
    `Total Pelanggan : ${formatNumber(rows.length)}`,
    `Sudah Dicatat   : ${formatNumber(recorded.length)} pelanggan`,
    `Total Pemakaian : ${formatNumber(totalUsage)} m³`,
    `• Tarif 1–30 m³ : ${formatNumber(totalTier1Usage)} m³ = ${formatRupiah(totalTier1Amount)}`,
    `• Tarif ≥31 m³  : ${formatNumber(totalTier2Usage)} m³ = ${formatRupiah(totalTier2Amount)}`,
    `• Total Admin   : ${formatRupiah(totalAdminAll)}`,
    ...(totalFineAll > 0 ? [`• Total Denda   : ${formatRupiah(totalFineAll)}`] : []),
    `Sudah Lunas     : ${formatNumber(paidRows.length)} (${formatRupiah(totalPaidAmount)})`,
    `Belum Lunas     : ${formatNumber(unpaidRows.length)} (${formatRupiah(totalUnpaidAmount)})`,
    `Total Tagihan   : ${formatRupiah(totalBillAll)}`,
  ];

  if (filterType === 'summary') {
    return [...headerLines, ...orgFooterLines].join('\n');
  }

  if (filterType === 'unpaid') {
    const maxList = 40;
    const listLines = unpaidRows.slice(0, maxList).map((r, i) => {
      const telatInfo =
        r.telatBulan > 0
          ? ` · Telat ${r.telatBulan} bln (Denda ${formatRupiah(r.denda)})`
          : '';
      const adminNote = r.biayaAdmin > 0 ? ` + Admin ${formatRupiah(r.biayaAdmin)}` : '';
      const usageNote = r.isRecorded
        ? `${formatNumber(r.pemakaian)} m³ (${formatTieredTariffInline(r)})${adminNote}`
        : 'Meter belum dicatat';
      return `${i + 1}. ${r.noMeter} (${r.nama || 'Tanpa Nama'}) — *${formatRupiah(
        r.tagihan
      )}*${telatInfo}\n   ${usageNote}`;
    });
    const extra =
      unpaidRows.length > maxList
        ? `\n...dan ${unpaidRows.length - maxList} pelanggan belum lunas lainnya.`
        : '';

    return [
      ...headerLines,
      ``,
      `*DAFTAR BELUM LUNAS (${unpaidRows.length}):*`,
      ...(listLines.length > 0 ? listLines : ['Semua pelanggan sudah lunas.']),
      ...(extra ? [extra] : []),
      ...orgFooterLines,
    ].join('\n');
  }

  // paid
  const maxList = 40;
  const listLines = paidRows.slice(0, maxList).map((r, i) => {
    const adminNote = r.biayaAdmin > 0 ? ` + Admin ${formatRupiah(r.biayaAdmin)}` : '';
    const usageNote = r.isRecorded
      ? `${formatNumber(r.pemakaian)} m³ (${formatTieredTariffInline(r)})${adminNote}`
      : '0 m³';
    return `${i + 1}. ${r.noMeter} (${r.nama || 'Tanpa Nama'}) — ${formatRupiah(
      r.tagihan
    )} [LUNAS]\n   ${usageNote}`;
  });
  const extra =
    paidRows.length > maxList
      ? `\n...dan ${paidRows.length - maxList} pelanggan lunas lainnya.`
      : '';

  return [
    ...headerLines,
    ``,
    `*DAFTAR SUDAH LUNAS (${paidRows.length}):*`,
    ...(listLines.length > 0 ? listLines : ['Belum ada pelanggan berstatus Lunas.']),
    ...(extra ? [extra] : []),
    ...orgFooterLines,
  ].join('\n');
}

export function calculateTieredBill(
  pemakaian: number,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF
): {
  tier1Usage: number;
  tier1Amount: number;
  tier2Usage: number;
  tier2Amount: number;
  tagihanAir: number;
} {
  const usage = Math.max(0, pemakaian);
  const tier1Usage = Math.min(usage, tariff.tier1Limit);
  const tier2Usage = Math.max(0, usage - tariff.tier1Limit);
  const tier1Amount = tier1Usage * Math.max(0, tariff.tier1Price);
  const tier2Amount = tier2Usage * Math.max(0, tariff.tier2Price);
  return {
    tier1Usage,
    tier1Amount,
    tier2Usage,
    tier2Amount,
    tagihanAir: tier1Amount + tier2Amount,
  };
}

export function toLocalIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function getFineTargetMonthInfo(
  timing: FineStartTiming,
  referenceDate: Date = new Date()
): {
  year: number;
  monthIndex0: number;
  label: string;
  maxDay: number;
} {
  const offset = timing === 'next_month' ? 1 : 0;
  const target = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth() + offset,
    1
  );
  const year = target.getFullYear();
  const monthIndex0 = target.getMonth();
  const label = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(target);
  return {
    year,
    monthIndex0,
    label,
    maxDay: getDaysInMonth(year, monthIndex0),
  };
}

export function resolveFineEffectiveDate(
  timing: FineStartTiming,
  dayOfMonth: number,
  referenceDate: Date = new Date()
): string {
  const { year, monthIndex0, maxDay } = getFineTargetMonthInfo(timing, referenceDate);
  const clampedDay = Math.max(1, Math.min(maxDay, Math.floor(dayOfMonth) || 1));
  return `${year}-${String(monthIndex0 + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function formatIndonesianDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const year = Number(match[1]);
  const monthIndex0 = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, monthIndex0, day);
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

export function isFineEffectiveOnDate(
  fineConfig?: FineConfig,
  referenceDate: Date = new Date()
): boolean {
  if (!fineConfig?.effectiveStartDate) return true;
  return toLocalIsoDate(referenceDate) >= fineConfig.effectiveStartDate;
}

export function calculateTieredFine(
  telatBulan: number,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG
): {
  telatBulan: number;
  denda: number;
  breakdownText: string;
} {
  const months = Math.max(0, Math.floor(Number(telatBulan) || 0));
  const base = Math.max(0, fineConfig.baseFine);

  if (months === 0) {
    return {
      telatBulan: 0,
      denda: 0,
      breakdownText: 'Tepat waktu (Rp 0)',
    };
  }

  if (!isFineEffectiveOnDate(fineConfig) && fineConfig.effectiveStartDate) {
    return {
      telatBulan: months,
      denda: 0,
      breakdownText: `Belum berlaku (mulai ${formatIndonesianDate(fineConfig.effectiveStartDate)})`,
    };
  }

  if (months === 1) {
    return {
      telatBulan: 1,
      denda: base,
      breakdownText: `Telat 1 bulan = ${formatRupiah(base)}`,
    };
  }

  const tierAmount = months * base;
  const totalFine = tierAmount + base;
  return {
    telatBulan: months,
    denda: totalFine,
    breakdownText: `Telat ${months} bulan = ${formatRupiah(tierAmount)} + ${formatRupiah(base)} = ${formatRupiah(totalFine)}`,
  };
}

export function computeMeterRow(
  record: MeterRecord,
  isDirty = false,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): ComputedMeterRow {
  const isRecorded = record.meterAkhir !== null && !Number.isNaN(record.meterAkhir);
  const rawDiff = isRecorded ? (record.meterAkhir as number) - record.meterAwal : 0;
  const hasError = isRecorded && rawDiff < 0;
  const pemakaian = isRecorded && rawDiff >= 0 ? rawDiff : 0;

  const effectiveTariff: TierTariffConfig = {
    tier1Limit: tariff.tier1Limit,
    tier1Price: record.harga > 0 ? record.harga : tariff.tier1Price,
    tier2Price: tariff.tier2Price,
  };
  const breakdown = calculateTieredBill(pemakaian, effectiveTariff);
  const fineResult = calculateTieredFine(record.telatBulan, fineConfig);
  const biayaAdmin =
    isRecorded && !hasError ? Math.max(0, adminFeeConfig.monthlyAdminFee) : 0;
  const tagihan = breakdown.tagihanAir + biayaAdmin + fineResult.denda;

  return {
    ...record,
    pemakaian,
    tier1Usage: breakdown.tier1Usage,
    tier1Amount: breakdown.tier1Amount,
    tier2Usage: breakdown.tier2Usage,
    tier2Amount: breakdown.tier2Amount,
    tagihanAir: breakdown.tagihanAir,
    biayaAdmin,
    denda: fineResult.denda,
    dendaBreakdown: fineResult.breakdownText,
    tagihan,
    hasError,
    isRecorded,
    isDirty,
  };
}

export function getCurrentIndonesianPeriode(): string {
  const now = new Date();
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(now);
}

export function getRecentIndonesianPeriodes(count = 3): string[] {
  const now = new Date();
  const periodes: string[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    periodes.push(
      new Intl.DateTimeFormat('id-ID', {
        month: 'long',
        year: 'numeric',
      }).format(d)
    );
  }
  return periodes;
}

export function generateSample3MonthDataset(
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price
): SandboxDataset {
  const periodes = getRecentIndonesianPeriodes(3);
  const [m1, m2, m3] = periodes;

  interface SampleCustomerPlan {
    no: number;
    noMeter: string;
    nama: string;
    alamat: string;
    noWa: string;
    months: [
      { awal: number; akhir: number | null; telat: number; status: PaymentStatus },
      { awal: number; akhir: number | null; telat: number; status: PaymentStatus },
      { awal: number; akhir: number | null; telat: number; status: PaymentStatus }
    ];
  }

  const plans: SampleCustomerPlan[] = [
    {
      no: 1,
      noMeter: 'TTM-001',
      nama: 'Budi Santoso',
      alamat: 'RT 01 / RW 01 · Dusun Krajan',
      noWa: '081200000001',
      months: [
        { awal: 100, akhir: 118, telat: 0, status: 'Lunas' },
        { awal: 118, akhir: 138, telat: 0, status: 'Lunas' },
        { awal: 138, akhir: 160, telat: 0, status: 'Lunas' },
      ],
    },
    {
      no: 2,
      noMeter: 'TTM-002',
      nama: 'Siti Aminah',
      alamat: 'RT 01 / RW 01 · Dusun Krajan',
      noWa: '081200000002',
      months: [
        { awal: 210, akhir: 244, telat: 0, status: 'Lunas' },
        { awal: 244, akhir: 276, telat: 0, status: 'Lunas' },
        { awal: 276, akhir: 314, telat: 0, status: 'Lunas' },
      ],
    },
    {
      no: 3,
      noMeter: 'TTM-003',
      nama: 'Slamet Riyadi',
      alamat: 'RT 02 / RW 01 · Dusun Krajan',
      noWa: '081200000003',
      months: [
        { awal: 300, akhir: 315, telat: 0, status: 'Lunas' },
        { awal: 315, akhir: 335, telat: 0, status: 'Belum Lunas' },
        { awal: 335, akhir: 357, telat: 1, status: 'Belum Lunas' },
      ],
    },
    {
      no: 4,
      noMeter: 'TTM-004',
      nama: 'Budi Hartono',
      alamat: 'RT 02 / RW 01 · Dusun Krajan',
      noWa: '081200000004',
      months: [
        { awal: 450, akhir: 468, telat: 0, status: 'Belum Lunas' },
        { awal: 468, akhir: 488, telat: 1, status: 'Belum Lunas' },
        { awal: 488, akhir: 512, telat: 2, status: 'Belum Lunas' },
      ],
    },
    {
      no: 5,
      noMeter: 'TTM-005',
      nama: 'Supriyanto',
      alamat: 'RT 03 / RW 02 · Dusun Tengah',
      noWa: '081200000005',
      months: [
        { awal: 500, akhir: 535, telat: 1, status: 'Belum Lunas' },
        { awal: 535, akhir: 570, telat: 2, status: 'Belum Lunas' },
        { awal: 570, akhir: 606, telat: 3, status: 'Belum Lunas' },
      ],
    },
    {
      no: 6,
      noMeter: 'TTM-006',
      nama: 'Dewi Lestari',
      alamat: 'RT 03 / RW 02 · Dusun Tengah',
      noWa: '081200000006',
      months: [
        { awal: 80, akhir: 94, telat: 0, status: 'Lunas' },
        { awal: 94, akhir: 110, telat: 0, status: 'Lunas' },
        { awal: 110, akhir: null, telat: 0, status: 'Belum Lunas' },
      ],
    },
    {
      no: 7,
      noMeter: 'TTM-007',
      nama: 'Agus Salim',
      alamat: 'RT 04 / RW 02 · Dusun Tengah',
      noWa: '081200000007',
      months: [
        { awal: 150, akhir: 172, telat: 0, status: 'Lunas' },
        { awal: 172, akhir: 195, telat: 0, status: 'Belum Lunas' },
        { awal: 195, akhir: null, telat: 1, status: 'Belum Lunas' },
      ],
    },
    {
      no: 8,
      noMeter: 'TTM-008',
      nama: 'Rina Kartika',
      alamat: 'RT 04 / RW 02 · Dusun Selatan',
      noWa: '081200000008',
      months: [
        { awal: 220, akhir: 232, telat: 0, status: 'Lunas' },
        { awal: 232, akhir: 247, telat: 0, status: 'Lunas' },
        { awal: 247, akhir: 265, telat: 0, status: 'Belum Lunas' },
      ],
    },
    {
      no: 9,
      noMeter: 'TTM-009',
      nama: 'Wahyu Pratama',
      alamat: 'RT 05 / RW 03 · Dusun Selatan',
      noWa: '081200000009',
      months: [
        { awal: 610, akhir: 645, telat: 0, status: 'Belum Lunas' },
        { awal: 645, akhir: 688, telat: 1, status: 'Belum Lunas' },
        { awal: 688, akhir: 733, telat: 2, status: 'Belum Lunas' },
      ],
    },
    {
      no: 10,
      noMeter: 'TTM-010',
      nama: 'Endang Susilowati',
      alamat: 'RT 05 / RW 03 · Dusun Selatan',
      noWa: '081200000010',
      months: [
        { awal: 90, akhir: 102, telat: 0, status: 'Belum Lunas' },
        { awal: 102, akhir: 118, telat: 1, status: 'Lunas' },
        { awal: 118, akhir: 136, telat: 0, status: 'Lunas' },
      ],
    },
  ];

  const buildMonthRows = (monthIndex: 0 | 1 | 2, periodeLabel: string): MeterRecord[] =>
    plans.map((p, idx) => {
      const m = p.months[monthIndex];
      return {
        sheetRowNumber: idx + 2,
        no: p.no,
        noMeter: p.noMeter,
        nama: p.nama,
        alamat: p.alamat,
        noWa: p.noWa,
        meterAwal: m.awal,
        meterAkhir: m.akhir,
        harga: defaultPrice,
        telatBulan: m.telat,
        status: m.status,
        periode: periodeLabel,
      };
    });

  return {
    title: 'Ujicoba TTM Air Desa (10 Pelanggan · 3 Bulan)',
    periodes,
    activePeriode: m3,
    sheetsByName: {
      [m1]: buildMonthRows(0, m1),
      [m2]: buildMonthRows(1, m2),
      [m3]: buildMonthRows(2, m3),
    },
  };
}

export function generateTemplateRows(
  count: number,
  defaultPrice: number,
  defaultPeriode: string,
  startIndex = 1
): MeterRecord[] {
  const rows: MeterRecord[] = [];
  for (let i = 0; i < count; i++) {
    const num = startIndex + i;
    const padded = String(num).padStart(3, '0');
    rows.push({
      sheetRowNumber: num + 1,
      no: num,
      noMeter: `TTM-${padded}`,
      nama: '',
      alamat: '',
      noWa: '',
      meterAwal: 0,
      meterAkhir: null,
      harga: defaultPrice,
      telatBulan: 0,
      status: 'Belum Lunas',
      periode: defaultPeriode,
    });
  }
  return rows;
}

function getMaxColumnIndex(mapping: ColumnMapping): number {
  return Math.max(
    mapping.noCol,
    mapping.noMeterCol,
    mapping.namaCol,
    mapping.alamatCol,
    mapping.meterAwalCol,
    mapping.meterAkhirCol,
    mapping.pemakaianCol,
    mapping.hargaCol,
    mapping.tagihanCol,
    mapping.telatCol,
    mapping.dendaCol,
    mapping.totalBayarCol,
    mapping.statusCol,
    mapping.periodeCol,
    mapping.noWaCol,
    14
  );
}

function buildSheetRowValues(
  record: MeterRecord,
  mapping: ColumnMapping,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Array<string | number> {
  const maxCol = getMaxColumnIndex(mapping);
  const row: Array<string | number> = new Array(maxCol + 1).fill('');
  const r = record.sheetRowNumber;
  const awalColLetter = columnIndexToLetter(mapping.meterAwalCol);
  const akhirColLetter = columnIndexToLetter(mapping.meterAkhirCol);
  const pemakaianColLetter = columnIndexToLetter(mapping.pemakaianCol);
  const hargaColLetter = columnIndexToLetter(mapping.hargaCol);
  const tagihanAirColLetter = columnIndexToLetter(mapping.tagihanCol);
  const telatColLetter = columnIndexToLetter(mapping.telatCol);
  const dendaColLetter = columnIndexToLetter(mapping.dendaCol);
  const baseFine = Math.max(0, fineConfig.baseFine);
  const adminFee = Math.max(0, adminFeeConfig.monthlyAdminFee);

  if (mapping.noCol >= 0) row[mapping.noCol] = record.no;
  if (mapping.noMeterCol >= 0) row[mapping.noMeterCol] = record.noMeter;
  if (mapping.namaCol >= 0) row[mapping.namaCol] = record.nama;
  if (mapping.alamatCol >= 0) row[mapping.alamatCol] = record.alamat;
  if (mapping.meterAwalCol >= 0) row[mapping.meterAwalCol] = record.meterAwal;
  if (mapping.meterAkhirCol >= 0) {
    row[mapping.meterAkhirCol] = record.meterAkhir === null ? '' : record.meterAkhir;
  }
  if (mapping.pemakaianCol >= 0) {
    row[mapping.pemakaianCol] = `=IF(${akhirColLetter}${r}="","",${akhirColLetter}${r}-${awalColLetter}${r})`;
  }
  if (mapping.hargaCol >= 0) row[mapping.hargaCol] = record.harga;
  if (mapping.tagihanCol >= 0) {
    row[mapping.tagihanCol] = `=IF(${pemakaianColLetter}${r}="","",IF(${pemakaianColLetter}${r}<=${tariff.tier1Limit},${pemakaianColLetter}${r}*${hargaColLetter}${r},${tariff.tier1Limit}*${hargaColLetter}${r}+(${pemakaianColLetter}${r}-${tariff.tier1Limit})*${tariff.tier2Price}))`;
  }
  if (mapping.telatCol >= 0) {
    row[mapping.telatCol] = Math.max(0, Math.floor(record.telatBulan || 0));
  }
  if (mapping.dendaCol >= 0) {
    row[mapping.dendaCol] = `=IF(OR(${telatColLetter}${r}="",${telatColLetter}${r}<=0),0,IF(${telatColLetter}${r}=1,${baseFine},${telatColLetter}${r}*${baseFine}+${baseFine}))`;
  }
  if (mapping.totalBayarCol >= 0) {
    row[mapping.totalBayarCol] = `=IF(${tagihanAirColLetter}${r}="",${dendaColLetter}${r},${tagihanAirColLetter}${r}+${adminFee}+${dendaColLetter}${r})`;
  }
  if (mapping.statusCol >= 0) row[mapping.statusCol] = record.status;
  if (mapping.periodeCol >= 0) row[mapping.periodeCol] = record.periode;
  if (mapping.noWaCol >= 0) row[mapping.noWaCol] = record.noWa;

  return row;
}

async function sheetsFetch(url: string, accessToken: string, options: RequestInit = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let errMsg = `Google Sheets error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) {
        errMsg = errJson.error.message;
      }
    } catch {
      // ignore json parse failure
    }
    throw new SheetsApiError(errMsg, res.status);
  }

  return res.json();
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SheetMetadata> {
  const data = await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=properties.title,sheets.properties`,
    accessToken
  );

  return {
    spreadsheetId,
    title: data.properties?.title || 'Google Sheet TTM',
    sheets: (data.sheets || []).map((s: any) => ({
      sheetId: s.properties.sheetId,
      title: s.properties.title,
      rowCount: s.properties.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties.gridProperties?.columnCount ?? 26,
    })),
  };
}

export function detectColumnMapping(headerRow: unknown[]): {
  mapping: ColumnMapping;
  missingFineHeaders: boolean;
  missingWaHeader: boolean;
} {
  const normalized = headerRow.map((cell) =>
    String(cell ?? '')
      .trim()
      .toLowerCase()
  );

  const findExactOrPartial = (keywords: string[]): number => {
    return normalized.findIndex((h) => keywords.some((kw) => h.includes(kw)));
  };

  const findNoMeterCol = (): number => {
    const kws = [
      'nomor pelanggan',
      'no. pelanggan',
      'no pelanggan',
      'id pelanggan',
      'no meter',
      'no. meter',
      'nomor meter',
      'nometer',
      'id meter',
      'nomor id',
      'no id',
    ];
    for (const kw of kws) {
      const exactIdx = normalized.findIndex((h) => h === kw);
      if (exactIdx >= 0) return exactIdx;
    }
    for (const kw of kws) {
      const partialIdx = normalized.findIndex((h) => h.includes(kw));
      if (partialIdx >= 0) return partialIdx;
    }
    return -1;
  };

  let noMeterCol = findNoMeterCol();
  if (noMeterCol < 0) noMeterCol = 1;

  let noCol = normalized.findIndex(
    (h, idx) => idx !== noMeterCol && (h === 'no' || h === 'no.' || h === 'nomor' || h === 'urut')
  );
  if (noCol < 0) noCol = 0;

  let namaCol = normalized.findIndex(
    (h, idx) =>
      idx !== noMeterCol &&
      ['nama pelanggan', 'nama lengkap', 'nama', 'warga'].some((kw) => h.includes(kw))
  );
  if (namaCol < 0) {
    namaCol = normalized.findIndex(
      (h, idx) => idx !== noMeterCol && h.includes('pelanggan')
    );
  }
  let alamatCol = normalized.findIndex(
    (h, idx) =>
      idx !== noMeterCol &&
      ['alamat', 'rt/rw', 'rt', 'rw', 'blok'].some((kw) => h.includes(kw))
  );
  if (alamatCol < 0) {
    alamatCol = normalized.findIndex(
      (h, idx) => idx !== noMeterCol && h.includes('dusun')
    );
  }
  const meterAwalCol = findExactOrPartial(['meter awal', 'stand awal', 'awal']);
  const meterAkhirCol = findExactOrPartial(['meter akhir', 'stand akhir', 'akhir']);
  const pemakaianCol = findExactOrPartial(['pemakaian', 'pakai', 'volume', 'kubik']);
  const hargaCol = findExactOrPartial(['harga', 'tarif', 'biaya/m3', 'biaya per']);
  const tagihanCol = findExactOrPartial(['tagihan air', 'tagihan (rp)', 'tagihan']);
  const statusCol = findExactOrPartial(['status', 'bayar', 'lunas', 'ket']);
  const periodeCol = findExactOrPartial(['periode', 'bulan']);

  const telatCol = normalized.findIndex(
    (h) => h.includes('telat') || h.includes('tunggakan') || h.includes('keterlambatan')
  );
  const dendaCol = findExactOrPartial(['denda']);
  const totalBayarCol = findExactOrPartial(['total bayar', 'total tagihan', 'jumlah bayar']);
  const waHeaderRe =
    /(?:^|[^a-z])(?:wa|hp|nowa|nohp)(?:$|[^a-z])|whatsapp|telepon|telp|handphone/;
  const detectedWaCol = normalized.findIndex(
    (h, idx) => idx !== noMeterCol && waHeaderRe.test(h)
  );

  // Backward compatibility: older 11-col sheet
  if (telatCol < 0 && dendaCol < 0 && totalBayarCol < 0) {
    const resolvedStatus = statusCol >= 0 ? statusCol : 9;
    const resolvedPeriode = periodeCol >= 0 ? periodeCol : 10;
    const nextStart = Math.max(resolvedStatus, resolvedPeriode, 10) + 1;
    const resolvedWaCol = detectedWaCol >= 0 ? detectedWaCol : nextStart + 3;

    return {
      missingFineHeaders: true,
      missingWaHeader: detectedWaCol < 0,
      mapping: {
        noCol,
        noMeterCol,
        namaCol: namaCol >= 0 ? namaCol : 2,
        alamatCol: alamatCol >= 0 ? alamatCol : 3,
        meterAwalCol: meterAwalCol >= 0 ? meterAwalCol : 4,
        meterAkhirCol: meterAkhirCol >= 0 ? meterAkhirCol : 5,
        pemakaianCol: pemakaianCol >= 0 ? pemakaianCol : 6,
        hargaCol: hargaCol >= 0 ? hargaCol : 7,
        tagihanCol: tagihanCol >= 0 ? tagihanCol : 8,
        statusCol: resolvedStatus,
        periodeCol: resolvedPeriode,
        telatCol: nextStart,
        dendaCol: nextStart + 1,
        totalBayarCol: nextStart + 2,
        noWaCol: resolvedWaCol,
      },
    };
  }

  const resolvedStatus = statusCol >= 0 ? statusCol : 12;
  const resolvedPeriode = periodeCol >= 0 ? periodeCol : 13;
  const resolvedWaCol =
    detectedWaCol >= 0
      ? detectedWaCol
      : Math.max(resolvedStatus, resolvedPeriode, totalBayarCol, 13) + 1;

  return {
    missingFineHeaders: false,
    missingWaHeader: detectedWaCol < 0,
    mapping: {
      noCol,
      noMeterCol,
      namaCol: namaCol >= 0 ? namaCol : 2,
      alamatCol: alamatCol >= 0 ? alamatCol : 3,
      meterAwalCol: meterAwalCol >= 0 ? meterAwalCol : 4,
      meterAkhirCol: meterAkhirCol >= 0 ? meterAkhirCol : 5,
      pemakaianCol: pemakaianCol >= 0 ? pemakaianCol : 6,
      hargaCol: hargaCol >= 0 ? hargaCol : 7,
      tagihanCol: tagihanCol >= 0 ? tagihanCol : 8,
      telatCol: telatCol >= 0 ? telatCol : 9,
      dendaCol: dendaCol >= 0 ? dendaCol : 10,
      totalBayarCol: totalBayarCol >= 0 ? totalBayarCol : 11,
      statusCol: resolvedStatus,
      periodeCol: resolvedPeriode,
      noWaCol: resolvedWaCol,
    },
  };
}

function parseNumericCell(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val)
    .replace(/[^0-9.,-]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseStatusCell(val: unknown): PaymentStatus {
  const s = String(val ?? '')
    .trim()
    .toLowerCase();
  if (s === 'lunas' || s === 'sudah lunas' || s === 'sudah bayar' || s === 'paid') {
    return 'Lunas';
  }
  return 'Belum Lunas';
}

export async function readSheetData(
  accessToken: string,
  spreadsheetId: string,
  sheetName: string,
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  defaultPeriode = getCurrentIndonesianPeriode()
): Promise<{
  isEmpty: boolean;
  rows: MeterRecord[];
  mapping: ColumnMapping;
  missingFineHeaders: boolean;
  missingWaHeader: boolean;
}> {
  const encodedRange = encodeURIComponent(`'${sheetName.replace(/'/g, "''")}'!A1:Z1000`);
  const data = await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodedRange}?valueRenderOption=UNFORMATTED_VALUE`,
    accessToken
  );

  const values: unknown[][] = data.values || [];
  if (values.length === 0) {
    return {
      isEmpty: true,
      rows: [],
      mapping: DEFAULT_MAPPING,
      missingFineHeaders: false,
      missingWaHeader: false,
    };
  }

  const headerRow = values[0] || [];
  const { mapping, missingFineHeaders, missingWaHeader } = detectColumnMapping(headerRow);
  const rows: MeterRecord[] = [];

  for (let i = 1; i < values.length; i++) {
    const raw = values[i] || [];
    const hasAnyContent = raw.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyContent) continue;

    const noVal = parseNumericCell(raw[mapping.noCol]);
    const noMeterVal = String(raw[mapping.noMeterCol] ?? '').trim();
    if (!noMeterVal) continue;
    const namaVal = String(raw[mapping.namaCol] ?? '').trim();
    const alamatVal = String(raw[mapping.alamatCol] ?? '').trim();
    const noWaVal = missingWaHeader ? '' : String(raw[mapping.noWaCol] ?? '').trim();
    const awalVal = parseNumericCell(raw[mapping.meterAwalCol]);
    const akhirVal = parseNumericCell(raw[mapping.meterAkhirCol]);
    const hargaVal = parseNumericCell(raw[mapping.hargaCol]);
    const telatVal = missingFineHeaders ? 0 : parseNumericCell(raw[mapping.telatCol]);
    const statusVal = parseStatusCell(raw[mapping.statusCol]);
    const periodeVal = String(raw[mapping.periodeCol] ?? '').trim() || defaultPeriode;

    rows.push({
      sheetRowNumber: i + 1,
      no: noVal ?? i,
      noMeter: noMeterVal,
      nama: namaVal,
      alamat: alamatVal,
      noWa: noWaVal,
      meterAwal: awalVal ?? 0,
      meterAkhir: akhirVal,
      harga: hargaVal ?? defaultPrice,
      telatBulan: Math.max(0, Math.floor(telatVal ?? 0)),
      status: statusVal,
      periode: periodeVal,
    });
  }

  return {
    isEmpty: rows.length === 0 && values.length <= 1,
    rows,
    mapping,
    missingFineHeaders,
    missingWaHeader,
  };
}

export async function createTTM400Spreadsheet(
  accessToken: string,
  title: string,
  defaultPrice: number,
  defaultPeriode: string,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Promise<{
  metadata: SheetMetadata;
  sheetName: string;
  rows: MeterRecord[];
  mapping: ColumnMapping;
}> {
  const sheetName = 'Data Pelanggan';
  const createRes = await sheetsFetch(SHEETS_API_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: title.trim() || 'TTM Air Desa - Pencatat Meteran (400 Pelanggan)',
      },
      sheets: [
        {
          properties: {
            title: sheetName,
            gridProperties: {
              rowCount: 450,
              columnCount: 16,
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  const spreadsheetId: string = createRes.spreadsheetId;
  const createdSheetId: number = createRes.sheets?.[0]?.properties?.sheetId ?? 0;

  const templateRows = generateTemplateRows(400, defaultPrice, defaultPeriode, 1);
  const allValues: Array<Array<string | number>> = [
    STANDARD_HEADERS,
    ...templateRows.map((row) =>
      buildSheetRowValues(row, DEFAULT_MAPPING, tariff, fineConfig, adminFeeConfig)
    ),
  ];

  const encodedRange = encodeURIComponent(`'${sheetName}'!A1:O401`);
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodedRange}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: `'${sheetName}'!A1:O401`,
        majorDimension: 'ROWS',
        values: allValues,
      }),
    }
  );

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          repeatCell: {
            range: {
              sheetId: createdSheetId,
              startRowIndex: 0,
              endRowIndex: 1,
              startColumnIndex: 0,
              endColumnIndex: 15,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.114, green: 0.306, blue: 0.847 },
                textFormat: {
                  foregroundColor: { red: 1, green: 1, blue: 1 },
                  bold: true,
                  fontSize: 10,
                },
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
          },
        },
        {
          repeatCell: {
            range: {
              sheetId: createdSheetId,
              startRowIndex: 1,
              endRowIndex: 401,
              startColumnIndex: 7,
              endColumnIndex: 12,
            },
            cell: {
              userEnteredFormat: {
                numberFormat: {
                  type: 'NUMBER',
                  pattern: '#,##0',
                },
              },
            },
            fields: 'userEnteredFormat.numberFormat',
          },
        },
      ],
    }),
  });

  const metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  return {
    metadata,
    sheetName,
    rows: templateRows,
    mapping: DEFAULT_MAPPING,
  };
}

export async function createSample3MonthSpreadsheet(
  accessToken: string,
  title: string,
  dataset: SandboxDataset,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Promise<{
  metadata: SheetMetadata;
  sheetName: string;
  rows: MeterRecord[];
  mapping: ColumnMapping;
}> {
  const created = await sheetsFetch(SHEETS_API_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: title.trim() || 'TTM Air Desa - Ujicoba 10 Pelanggan (3 Bulan)',
      },
      sheets: dataset.periodes.map((periodeName) => ({
        properties: {
          title: periodeName,
          gridProperties: {
            rowCount: 100,
            columnCount: 16,
            frozenRowCount: 1,
          },
        },
      })),
    }),
  });

  const spreadsheetId: string = created.spreadsheetId;
  const createdSheets: Array<{ sheetId: number; title: string }> = (created.sheets || []).map(
    (s: any) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title ?? '',
    })
  );

  const dataEntries: Array<{ range: string; values: Array<Array<string | number>> }> = [];
  const formatRequests: any[] = [];

  for (const sheetMeta of createdSheets) {
    const monthRows = dataset.sheetsByName[sheetMeta.title] || [];
    const escaped = sheetMeta.title.replace(/'/g, "''");
    const lastRow = Math.max(2, monthRows.length + 1);
    const allValues: Array<Array<string | number>> = [
      STANDARD_HEADERS,
      ...monthRows.map((row) =>
        buildSheetRowValues(row, DEFAULT_MAPPING, tariff, fineConfig, adminFeeConfig)
      ),
    ];

    dataEntries.push({
      range: `'${escaped}'!A1:O${lastRow}`,
      values: allValues,
    });

    formatRequests.push(
      {
        repeatCell: {
          range: {
            sheetId: sheetMeta.sheetId,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: 15,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.114, green: 0.306, blue: 0.847 },
              textFormat: {
                foregroundColor: { red: 1, green: 1, blue: 1 },
                bold: true,
                fontSize: 10,
              },
              horizontalAlignment: 'CENTER',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields:
            'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: sheetMeta.sheetId,
            startRowIndex: 1,
            endRowIndex: lastRow,
            startColumnIndex: 7,
            endColumnIndex: 12,
          },
          cell: {
            userEnteredFormat: {
              numberFormat: {
                type: 'NUMBER',
                pattern: '#,##0',
              },
            },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      }
    );
  }

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: dataEntries,
    }),
  });

  if (formatRequests.length > 0) {
    await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ requests: formatRequests }),
    });
  }

  const metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const activeSheet = dataset.activePeriode || dataset.periodes[dataset.periodes.length - 1];
  return {
    metadata,
    sheetName: activeSheet,
    rows: dataset.sheetsByName[activeSheet] || [],
    mapping: DEFAULT_MAPPING,
  };
}

export async function initializeSheetWith400Template(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  sheetName: string,
  currentRowCount: number,
  defaultPrice: number,
  defaultPeriode: string,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Promise<{ rows: MeterRecord[]; mapping: ColumnMapping }> {
  if (currentRowCount < 410) {
    await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            appendDimension: {
              sheetId,
              dimension: 'ROWS',
              length: 410 - currentRowCount,
            },
          },
        ],
      }),
    });
  }

  const templateRows = generateTemplateRows(400, defaultPrice, defaultPeriode, 1);
  const allValues: Array<Array<string | number>> = [
    STANDARD_HEADERS,
    ...templateRows.map((row) =>
      buildSheetRowValues(row, DEFAULT_MAPPING, tariff, fineConfig, adminFeeConfig)
    ),
  ];

  const escaped = sheetName.replace(/'/g, "''");
  const encodedRange = encodeURIComponent(`'${escaped}'!A1:O401`);
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodedRange}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: `'${escaped}'!A1:O401`,
        majorDimension: 'ROWS',
        values: allValues,
      }),
    }
  );

  return { rows: templateRows, mapping: DEFAULT_MAPPING };
}

export async function saveRowsToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  sheetName: string,
  currentRowCount: number,
  mapping: ColumnMapping,
  rowsToSave: MeterRecord[],
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  ensureFineHeaders = false,
  ensureWaHeader = false,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Promise<void> {
  if (rowsToSave.length === 0) return;

  const maxRowNeeded = Math.max(...rowsToSave.map((r) => r.sheetRowNumber));
  if (maxRowNeeded > currentRowCount) {
    await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            appendDimension: {
              sheetId,
              dimension: 'ROWS',
              length: maxRowNeeded - currentRowCount + 20,
            },
          },
        ],
      }),
    });
  }

  const escaped = sheetName.replace(/'/g, "''");
  const maxColIndex = getMaxColumnIndex(mapping);
  const lastColLetter = columnIndexToLetter(maxColIndex);

  const sorted = [...rowsToSave].sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  const dataEntries: Array<{ range: string; values: Array<Array<string | number>> }> = [];

  if (ensureFineHeaders) {
    const telatL = columnIndexToLetter(mapping.telatCol);
    const totalL = columnIndexToLetter(mapping.totalBayarCol);
    dataEntries.push({
      range: `'${escaped}'!${telatL}1:${totalL}1`,
      values: [['Telat (Bulan)', 'Denda (Rp)', 'Total Bayar (Rp)']],
    });
  }

  if (ensureWaHeader) {
    const waL = columnIndexToLetter(mapping.noWaCol);
    dataEntries.push({
      range: `'${escaped}'!${waL}1`,
      values: [['No WA / HP']],
    });
  }

  let groupStart = sorted[0];
  let groupValues: Array<Array<string | number>> = [
    buildSheetRowValues(sorted[0], mapping, tariff, fineConfig, adminFeeConfig),
  ];
  let prevRowNum = sorted[0].sheetRowNumber;

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur.sheetRowNumber === prevRowNum + 1) {
      groupValues.push(buildSheetRowValues(cur, mapping, tariff, fineConfig, adminFeeConfig));
    } else {
      dataEntries.push({
        range: `'${escaped}'!A${groupStart.sheetRowNumber}:${lastColLetter}${prevRowNum}`,
        values: groupValues,
      });
      groupStart = cur;
      groupValues = [buildSheetRowValues(cur, mapping, tariff, fineConfig, adminFeeConfig)];
    }
    prevRowNum = cur.sheetRowNumber;
  }

  dataEntries.push({
    range: `'${escaped}'!A${groupStart.sheetRowNumber}:${lastColLetter}${prevRowNum}`,
    values: groupValues,
  });

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: dataEntries,
    }),
  });
}

export async function deleteSheetRow(
  accessToken: string,
  spreadsheetId: string,
  sheetId: number,
  sheetRowNumber: number
): Promise<void> {
  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: sheetRowNumber - 1,
              endIndex: sheetRowNumber,
            },
          },
        },
      ],
    }),
  });
}

export async function createWorkbookSpreadsheet(
  accessToken: string,
  dataset: SandboxDataset,
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Promise<{
  metadata: SheetMetadata;
  activeSheetName: string;
  mapping: ColumnMapping;
}> {
  const periodes =
    dataset.periodes.length > 0 ? dataset.periodes : [getCurrentIndonesianPeriode()];

  const created = await sheetsFetch(SHEETS_API_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        title: dataset.title.trim() || 'PAMSIMAS Digital - Pencatat Meteran',
      },
      sheets: periodes.map((periodeName) => {
        const count = (dataset.sheetsByName[periodeName] || []).length;
        return {
          properties: {
            title: periodeName.slice(0, 99),
            gridProperties: {
              rowCount: Math.max(100, count + 50),
              columnCount: 16,
              frozenRowCount: 1,
            },
          },
        };
      }),
    }),
  });

  const spreadsheetId: string = created.spreadsheetId;
  const createdSheets: Array<{ sheetId: number; title: string }> = (
    created.sheets || []
  ).map((s: any) => ({
    sheetId: s.properties?.sheetId ?? 0,
    title: s.properties?.title ?? '',
  }));

  const dataEntries: Array<{ range: string; values: Array<Array<string | number>> }> =
    [];
  const formatRequests: any[] = [];

  for (const sheetMeta of createdSheets) {
    const rawRows = dataset.sheetsByName[sheetMeta.title] || [];
    const normalizedRows = rawRows.map((row, idx) => ({
      ...row,
      sheetRowNumber: idx + 2,
    }));
    const escaped = sheetMeta.title.replace(/'/g, "''");
    const lastRow = Math.max(2, normalizedRows.length + 1);
    const allValues: Array<Array<string | number>> = [
      STANDARD_HEADERS,
      ...normalizedRows.map((row) =>
        buildSheetRowValues(row, DEFAULT_MAPPING, tariff, fineConfig, adminFeeConfig)
      ),
    ];

    dataEntries.push({
      range: `'${escaped}'!A1:O${lastRow}`,
      values: allValues,
    });

    formatRequests.push(
      {
        repeatCell: {
          range: {
            sheetId: sheetMeta.sheetId,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: 15,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.114, green: 0.306, blue: 0.847 },
              textFormat: {
                foregroundColor: { red: 1, green: 1, blue: 1 },
                bold: true,
                fontSize: 10,
              },
              horizontalAlignment: 'CENTER',
              verticalAlignment: 'MIDDLE',
            },
          },
          fields:
            'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: sheetMeta.sheetId,
            startRowIndex: 1,
            endRowIndex: lastRow,
            startColumnIndex: 7,
            endColumnIndex: 12,
          },
          cell: {
            userEnteredFormat: {
              numberFormat: {
                type: 'NUMBER',
                pattern: '#,##0',
              },
            },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      }
    );
  }

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: dataEntries,
    }),
  });

  if (formatRequests.length > 0) {
    await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ requests: formatRequests }),
    });
  }

  const metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const activeSheetName =
    metadata.sheets.find((s) => s.title === dataset.activePeriode)?.title ||
    metadata.sheets[0]?.title ||
    periodes[0];

  return {
    metadata,
    activeSheetName,
    mapping: DEFAULT_MAPPING,
  };
}

export async function syncAllRowsToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  targetSheetName: string,
  rows: MeterRecord[],
  tariff: TierTariffConfig = DEFAULT_TIER_TARIFF,
  fineConfig: FineConfig = DEFAULT_FINE_CONFIG,
  adminFeeConfig: AdminFeeConfig = DEFAULT_ADMIN_FEE_CONFIG
): Promise<{
  metadata: SheetMetadata;
  sheetId: number;
  sheetName: string;
  syncedCount: number;
}> {
  let metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  let targetSheet = metadata.sheets.find((s) => s.title === targetSheetName);

  // If the target period tab does not exist yet in the spreadsheet, create it safely
  if (!targetSheet) {
    const addRes = await sheetsFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: targetSheetName.slice(0, 99),
                  gridProperties: {
                    rowCount: Math.max(100, rows.length + 50),
                    columnCount: 16,
                    frozenRowCount: 1,
                  },
                },
              },
            },
          ],
        }),
      }
    );

    const addedProps = addRes?.replies?.[0]?.addSheet?.properties;
    const newSheetId: number = addedProps?.sheetId ?? 0;

    await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            repeatCell: {
              range: {
                sheetId: newSheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: 15,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.114, green: 0.306, blue: 0.847 },
                  textFormat: {
                    foregroundColor: { red: 1, green: 1, blue: 1 },
                    bold: true,
                    fontSize: 10,
                  },
                  horizontalAlignment: 'CENTER',
                  verticalAlignment: 'MIDDLE',
                },
              },
              fields:
                'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
            },
          },
        ],
      }),
    });

    metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
    targetSheet =
      metadata.sheets.find((s) => s.title === targetSheetName.slice(0, 99)) ||
      metadata.sheets[0];
  }

  if (!targetSheet) {
    throw new Error('Tab sheet tujuan tidak ditemukan pada Google Spreadsheet.');
  }

  const normalizedRows: MeterRecord[] = rows.map((row, idx) => ({
    ...row,
    sheetRowNumber: idx + 2,
  }));

  const neededRowCount = Math.max(normalizedRows.length + 10, 50);
  if (neededRowCount > targetSheet.rowCount) {
    await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            appendDimension: {
              sheetId: targetSheet.sheetId,
              dimension: 'ROWS',
              length: neededRowCount - targetSheet.rowCount + 20,
            },
          },
        ],
      }),
    });
  }

  const escaped = targetSheet.title.replace(/'/g, "''");
  const allValues: Array<Array<string | number>> = [
    STANDARD_HEADERS,
    ...normalizedRows.map((row) =>
      buildSheetRowValues(row, DEFAULT_MAPPING, tariff, fineConfig, adminFeeConfig)
    ),
  ];

  const lastRow = Math.max(1, allValues.length);
  const encodedWriteRange = encodeURIComponent(`'${escaped}'!A1:O${lastRow}`);
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodedWriteRange}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: `'${escaped}'!A1:O${lastRow}`,
        majorDimension: 'ROWS',
        values: allValues,
      }),
    }
  );

  // Clear leftover rows if the sheet previously had more rows than current workbook
  const clearStartRow = allValues.length + 1;
  const maxExistingRows = Math.max(targetSheet.rowCount, clearStartRow);
  if (clearStartRow <= maxExistingRows) {
    const encodedClearRange = encodeURIComponent(
      `'${escaped}'!A${clearStartRow}:O${maxExistingRows}`
    );
    await sheetsFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodedClearRange}:clear`,
      accessToken,
      { method: 'POST' }
    );
  }

  return {
    metadata,
    sheetId: targetSheet.sheetId,
    sheetName: targetSheet.title,
    syncedCount: normalizedRows.length,
  };
}

export const DUSUN_CODE_MAP: Record<string, string> = {
  A: 'Plesungan Raya',
  B: 'Bonorejo',
  C: 'Plesungan',
  D: 'Malangrejo',
};

export const DUSUN_FILTER_OPTIONS = [
  { code: 'A', name: 'Plesungan Raya', label: 'A · Plesungan Raya' },
  { code: 'B', name: 'Bonorejo', label: 'B · Bonorejo' },
  { code: 'C', name: 'Plesungan', label: 'C · Plesungan' },
  { code: 'D', name: 'Malangrejo', label: 'D · Malangrejo' },
] as const;

export function normalizeCustomerCodeKey(noMeter?: string | null): string {
  return String(noMeter ?? '').trim().toUpperCase();
}

export function getDusunFromCustomerCode(
  noMeter?: string | null
): { code: string; name: string } | null {
  const cleaned = normalizeCustomerCodeKey(noMeter);
  if (!cleaned) return null;
  const match = cleaned.match(/^([A-D])(?:[.\-\s_]|$|\d)/);
  if (!match) return null;
  const code = match[1];
  const name = DUSUN_CODE_MAP[code];
  return name ? { code, name } : null;
}

export const EMPTY_ALAMAT_FILTER_KEY = '__empty__';

export interface AlamatFilterOption {
  key: string;
  label: string;
  count: number;
}

export function getAlamatDisplayLabel(alamat?: string | null): string {
  return String(alamat ?? '').trim().replace(/\s+/g, ' ');
}

export function normalizeAlamatKey(alamat?: string | null): string {
  return getAlamatDisplayLabel(alamat).toLowerCase();
}

export function buildAlamatFilterOptions(
  rows: ReadonlyArray<{ alamat?: string | null }>
): { options: AlamatFilterOption[]; emptyCount: number } {
  const map = new Map<string, AlamatFilterOption>();
  let emptyCount = 0;

  for (const row of rows) {
    const label = getAlamatDisplayLabel(row.alamat);
    if (!label) {
      emptyCount++;
      continue;
    }
    const key = label.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.count++;
    } else {
      map.set(key, { key, label, count: 1 });
    }
  }

  const options = Array.from(map.values()).sort((a, b) =>
    a.label.localeCompare(b.label, 'id', { sensitivity: 'base' })
  );

  return { options, emptyCount };
}

export interface ImportFailureItem {
  excelRowNumber: number;
  noMeter: string;
  nama: string;
  reason: string;
}

export interface ImportPresentColumns {
  no: boolean;
  nama: boolean;
  alamat: boolean;
  noWa: boolean;
  meterAwal: boolean;
  meterAkhir: boolean;
  harga: boolean;
  telatBulan: boolean;
  status: boolean;
  periode: boolean;
}

export interface ExcelImportResult {
  rows: MeterRecord[];
  failed: ImportFailureItem[];
  presentColumns: ImportPresentColumns;
  missingNoMeterHeader: boolean;
  totalDataRows: number;
}

function isCustomerCodeQuery(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  return (
    /^\d+$/.test(trimmed) ||
    /^ttm/i.test(trimmed) ||
    /^[a-z]\.?$/i.test(trimmed) ||
    /^[a-z]+[.\-_]\d*$/i.test(trimmed) ||
    /^[a-d]\d+$/i.test(trimmed)
  );
}

export function matchMeterNumber(candidate: string, query: string): boolean {
  const normCandidate = candidate.trim().toUpperCase();
  const normQuery = query.trim().toUpperCase();
  if (!normQuery) return false;
  if (normCandidate === normQuery) return true;

  const compactCand = normCandidate.replace(/[\s.\-_]/g, '');
  const compactQuery = normQuery.replace(/[\s.\-_]/g, '');
  if (compactCand && compactCand === compactQuery) return true;

  if (/^[A-Z]+\.$/.test(normQuery) && normCandidate.startsWith(normQuery)) {
    return true;
  }

  if (
    /^[A-Z]+[.\-_]\d+$/.test(normQuery) ||
    /^[A-D]\d+$/.test(normQuery)
  ) {
    if (normCandidate.startsWith(normQuery) || compactCand.startsWith(compactQuery)) {
      return true;
    }
    const qParts = normQuery.match(/^([A-Z]+)[.\-_]?(\d+)$/);
    const cParts = normCandidate.match(/^([A-Z]+)[.\-_]?0*(\d+)$/);
    if (qParts && cParts && qParts[1] === cParts[1] && parseInt(qParts[2], 10) === parseInt(cParts[2], 10)) {
      return true;
    }
  }

  if (/^\d+$/.test(normQuery)) {
    const queryNum = parseInt(normQuery, 10);
    const tailMatch = normCandidate.match(/^(?:(?:TTM|[A-Z]+)[.\-_\s]*)?0*(\d+)$/);
    if (tailMatch && parseInt(tailMatch[1], 10) === queryNum) {
      return true;
    }
  }

  return false;
}

export type SearchLookupMode = 'all' | 'meter' | 'name';

export function searchMeterCustomers<T extends { noMeter: string; nama: string }>(
  records: T[],
  query: string,
  mode: SearchLookupMode = 'all'
): T[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const upperQuery = trimmed.toUpperCase();
  const lowerQuery = trimmed.toLowerCase();
  const nameTokens = lowerQuery.split(/\s+/).filter(Boolean);

  if (mode === 'meter' || mode === 'all') {
    const exactMeter = records.find(
      (r) => r.noMeter.trim().toUpperCase() === upperQuery
    );
    if (exactMeter) {
      return [exactMeter];
    }

    const meterMatches = records.filter((r) => matchMeterNumber(r.noMeter, trimmed));
    if (meterMatches.length > 0 && (mode === 'meter' || isCustomerCodeQuery(trimmed))) {
      return meterMatches;
    }

    if (mode === 'meter') {
      return [];
    }
  }

  // Search by customer name (case-insensitive multi-token match)
  const nameMatches = records.filter((r) => {
    const normName = r.nama.trim().toLowerCase();
    if (!normName) return false;
    return nameTokens.every((token) => normName.includes(token));
  });

  // Sort: exact name match first, then prefix match, then alphabetical
  nameMatches.sort((a, b) => {
    const aName = a.nama.trim().toLowerCase();
    const bName = b.nama.trim().toLowerCase();
    const aExact = aName === lowerQuery ? 0 : aName.startsWith(lowerQuery) ? 1 : 2;
    const bExact = bName === lowerQuery ? 0 : bName.startsWith(lowerQuery) ? 1 : 2;
    if (aExact !== bExact) return aExact - bExact;
    return aName.localeCompare(bName, 'id');
  });

  return nameMatches;
}

export function create400CustomerWorkbook(
  title = 'Buku Meteran Air TTM Desa',
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  periode = getCurrentIndonesianPeriode()
): SandboxDataset {
  const rows = generateTemplateRows(400, defaultPrice, periode, 1);
  return {
    title: title.trim() || 'Buku Meteran Air TTM Desa',
    periodes: [periode],
    activePeriode: periode,
    sheetsByName: {
      [periode]: rows,
    },
  };
}

function escapeCsvCell(value: string | number | null): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportRowsToCsv(
  rows: ComputedMeterRow[],
  workbookTitle = 'TTM-Air-Desa',
  periode = ''
): void {
  const headers = [
    'No',
    'No Meter',
    'Nama Pelanggan',
    'Alamat / RT-RW',
    'Meter Awal',
    'Meter Akhir',
    'Pemakaian (m3)',
    'Harga / m3',
    'Tagihan Air (Rp)',
    'Biaya Admin (Rp)',
    'Telat (Bulan)',
    'Denda (Rp)',
    'Total Bayar (Rp)',
    'Status Bayar',
    'Periode',
    'No WA / HP',
  ];

  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((r) =>
      [
        r.no,
        r.noMeter,
        r.nama,
        r.alamat,
        r.meterAwal,
        r.meterAkhir === null ? '' : r.meterAkhir,
        r.isRecorded && !r.hasError ? r.pemakaian : 0,
        r.harga,
        r.isRecorded && !r.hasError ? r.tagihanAir : 0,
        r.isRecorded && !r.hasError ? r.biayaAdmin : 0,
        r.telatBulan,
        r.denda,
        r.hasError ? 0 : r.tagihan,
        r.status,
        r.periode,
        r.noWa,
      ]
        .map((c) => escapeCsvCell(c))
        .join(',')
    ),
  ];

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = `${workbookTitle}-${periode || 'data'}`
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-');
  a.href = url;
  a.download = `${safeName}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function exportRowsToExcel(
  rows: ComputedMeterRow[],
  workbookTitle = 'TTM-Air-Desa',
  periode = ''
): void {
  const headers = [
    'No',
    'Nomor Pelanggan',
    'Dusun',
    'Nama Pelanggan',
    'Alamat / RT-RW',
    'Meter Awal',
    'Meter Akhir',
    'Pemakaian (m3)',
    'Harga / m3',
    'Tagihan Air (Rp)',
    'Biaya Admin (Rp)',
    'Telat (Bulan)',
    'Denda (Rp)',
    'Total Bayar (Rp)',
    'Status Bayar',
    'Periode',
    'No WA / HP',
  ];

  const dataRows = rows.map((r) => [
    r.no,
    r.noMeter,
    getAlamatDisplayLabel(r.alamat),
    r.nama,
    r.alamat,
    r.meterAwal,
    r.meterAkhir === null ? '' : r.meterAkhir,
    r.isRecorded && !r.hasError ? r.pemakaian : 0,
    r.harga,
    r.isRecorded && !r.hasError ? r.tagihanAir : 0,
    r.isRecorded && !r.hasError ? r.biayaAdmin : 0,
    r.telatBulan,
    r.denda,
    r.hasError ? 0 : r.tagihan,
    r.status,
    r.periode,
    r.noWa,
  ]);

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...dataRows]);
  // Ensure Nomor Pelanggan column is stored strictly as text in exported Excel files
  for (let i = 0; i < dataRows.length; i++) {
    const cellRef = XLSX.utils.encode_cell({ r: i + 1, c: 1 });
    if (worksheet[cellRef]) {
      worksheet[cellRef].t = 's';
      worksheet[cellRef].z = '@';
    }
  }
  const workbook = XLSX.utils.book_new();
  const safeSheetName = (periode || 'Tagihan').replace(/[\\/?*[\]:]/g, '-').slice(0, 31);
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName || 'Tagihan');

  const safeFileName = `${workbookTitle}-${periode || 'data'}`
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-');
  XLSX.writeFile(workbook, `${safeFileName}.xlsx`);
}

export function downloadCustomerTemplateExcel(organizationName?: string): void {
  const headers = [
    'Nomor Pelanggan',
    'Nama Pelanggan',
    'Nomor WA',
    'Alamat',
    'Stand Meter Terakhir',
  ];

  const exampleRows = [
    ['A.001', 'Contoh Warga Plesungan Raya', '081234567890', 'RT 01 / RW 01', '0'],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...exampleRows]);
  // Format column A (Nomor Pelanggan) explicitly as text so leading zeros & dots are preserved
  for (let r = 0; r <= 500; r++) {
    const ref = XLSX.utils.encode_cell({ r, c: 0 });
    if (worksheet[ref]) {
      worksheet[ref].t = 's';
      worksheet[ref].z = '@';
    }
  }
  worksheet['!cols'] = [
    { wch: 18 },
    { wch: 28 },
    { wch: 18 },
    { wch: 28 },
    { wch: 22 },
  ];

  const guideRows = [
    ['KODE', 'NAMA DUSUN', 'CONTOH NOMOR'],
    ['A', 'Plesungan Raya', 'A.001, A.002'],
    ['B', 'Bonorejo', 'B.001, B.002'],
    ['C', 'Plesungan', 'C.001, C.002'],
    ['D', 'Malangrejo', 'D.001, D.002'],
    ['', '', ''],
    ['Catatan', 'Kolom "Nomor Pelanggan" wajib diisi sesuai buku manual. Simpan sebagai teks agar angka 0 di depan dan titik tetap utuh.', ''],
  ];
  const guideSheet = XLSX.utils.aoa_to_sheet(guideRows);
  guideSheet['!cols'] = [{ wch: 14 }, { wch: 48 }, { wch: 18 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Data Pelanggan');
  XLSX.utils.book_append_sheet(workbook, guideSheet, 'Kode Dusun');

  const safeOrg = (organizationName || 'PAMSIMAS')
    .trim()
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  XLSX.writeFile(workbook, `Template-Pelanggan-${safeOrg || 'PAMSIMAS'}.xlsx`);
}

function mapSheetMatrixToImportResult(
  matrix: string[][],
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  defaultPeriode = getCurrentIndonesianPeriode()
): ExcelImportResult {
  const emptyPresent: ImportPresentColumns = {
    no: false,
    nama: false,
    alamat: false,
    noWa: false,
    meterAwal: false,
    meterAkhir: false,
    harga: false,
    telatBulan: false,
    status: false,
    periode: false,
  };

  // Preserve original 1-based Excel row numbers
  const indexedNonEmpty = matrix
    .map((cols, idx) => ({ cols, excelRowNumber: idx + 1 }))
    .filter(({ cols }) => cols.some((cell) => String(cell ?? '').trim() !== ''));

  if (indexedNonEmpty.length < 2) {
    return {
      rows: [],
      failed: [],
      presentColumns: emptyPresent,
      missingNoMeterHeader: false,
      totalDataRows: 0,
    };
  }

  // Detect header row within first 10 non-empty rows (handles Excel files with title rows)
  let headerEntryIdx = 0;
  for (let i = 0; i < Math.min(10, indexedNonEmpty.length); i++) {
    const joined = indexedNonEmpty[i].cols
      .map((c) => String(c ?? '').toLowerCase())
      .join(' ');
    if (
      joined.includes('nomor pelanggan') ||
      joined.includes('no pelanggan') ||
      joined.includes('no. pelanggan') ||
      joined.includes('nama') ||
      joined.includes('no meter') ||
      joined.includes('nomor id') ||
      joined.includes('meter awal') ||
      joined.includes('stand meter')
    ) {
      headerEntryIdx = i;
      break;
    }
  }

  const headerCols = indexedNonEmpty[headerEntryIdx].cols.map((h) =>
    String(h ?? '').trim().toLowerCase()
  );

  const findPriorityIdx = (kws: string[], excludeIdx = -1): number => {
    for (const kw of kws) {
      const exact = headerCols.findIndex((h, idx) => idx !== excludeIdx && h === kw);
      if (exact >= 0) return exact;
    }
    for (const kw of kws) {
      const partial = headerCols.findIndex((h, idx) => idx !== excludeIdx && h.includes(kw));
      if (partial >= 0) return partial;
    }
    return -1;
  };

  const noMeterIdx = findPriorityIdx([
    'nomor pelanggan',
    'no. pelanggan',
    'no pelanggan',
    'id pelanggan',
    'no meter',
    'no. meter',
    'nomor meter',
    'nometer',
    'nomor id',
    'no id',
    'id meter',
  ]);

  const noIdx = headerCols.findIndex(
    (h, idx) => idx !== noMeterIdx && (h === 'no' || h === 'no.' || h === 'nomor' || h === 'urut')
  );

  let namaIdx = findPriorityIdx(['nama pelanggan', 'nama lengkap', 'nama', 'warga'], noMeterIdx);
  if (namaIdx < 0) {
    namaIdx = findPriorityIdx(['pelanggan'], noMeterIdx);
  }

  let alamatIdx = findPriorityIdx(['alamat', 'rt/rw', 'rt', 'rw', 'blok'], noMeterIdx);
  if (alamatIdx < 0) {
    alamatIdx = findPriorityIdx(['dusun'], noMeterIdx);
  }

  const waHeaderRe =
    /(?:^|[^a-z])(?:wa|hp|nowa|nohp)(?:$|[^a-z])|whatsapp|telepon|telp|handphone/;
  const waIdx = headerCols.findIndex(
    (h, idx) => idx !== noMeterIdx && waHeaderRe.test(h)
  );

  const explicitAwalIdx = findPriorityIdx(['meter awal', 'stand awal', 'awal'], noMeterIdx);
  const explicitAkhirIdx = findPriorityIdx(['meter akhir', 'stand akhir'], noMeterIdx);
  const lastMeterIdx = findPriorityIdx(
    ['stand meter terakhir', 'meter terakhir', 'stand terakhir', 'stand meter'],
    noMeterIdx
  );

  // If importing simple customer template ("Stand Meter Terakhir" without "Meter Awal"),
  // map Stand Meter Terakhir -> meterAwal and leave meterAkhir blank for first billing cycle.
  const awalIdx = explicitAwalIdx >= 0 ? explicitAwalIdx : lastMeterIdx;
  const akhirIdx =
    explicitAkhirIdx >= 0
      ? explicitAkhirIdx
      : explicitAwalIdx >= 0
      ? findPriorityIdx(['akhir'], noMeterIdx)
      : -1;

  const hargaIdx = findPriorityIdx(['harga', 'tarif'], noMeterIdx);
  const telatIdx = headerCols.findIndex(
    (h, idx) => idx !== noMeterIdx && (h.includes('telat') || h.includes('tunggakan'))
  );
  const statusIdx = findPriorityIdx(['status', 'lunas'], noMeterIdx);
  const periodeIdx = findPriorityIdx(['periode', 'bulan'], noMeterIdx);

  const presentColumns: ImportPresentColumns = {
    no: noIdx >= 0,
    nama: namaIdx >= 0,
    alamat: alamatIdx >= 0,
    noWa: waIdx >= 0,
    meterAwal: awalIdx >= 0,
    meterAkhir: akhirIdx >= 0,
    harga: hargaIdx >= 0,
    telatBulan: telatIdx >= 0,
    status: statusIdx >= 0,
    periode: periodeIdx >= 0,
  };

  if (noMeterIdx < 0) {
    const failedRows: ImportFailureItem[] = indexedNonEmpty
      .slice(headerEntryIdx + 1)
      .map(({ cols, excelRowNumber }) => ({
        excelRowNumber,
        noMeter: '',
        nama: namaIdx >= 0 ? String(cols[namaIdx] ?? '').trim() : '',
        reason: 'Kolom "Nomor Pelanggan" tidak ditemukan di baris judul Excel.',
      }));
    return {
      rows: [],
      failed: failedRows,
      presentColumns,
      missingNoMeterHeader: true,
      totalDataRows: failedRows.length,
    };
  }

  const records: MeterRecord[] = [];
  const failed: ImportFailureItem[] = [];
  const seenKeys = new Map<string, number>();
  let totalDataRows = 0;
  let seq = 1;

  for (let i = headerEntryIdx + 1; i < indexedNonEmpty.length; i++) {
    const { cols, excelRowNumber } = indexedNonEmpty[i];
    const noMeter = String(cols[noMeterIdx] ?? '').trim();
    const nama = namaIdx >= 0 ? String(cols[namaIdx] ?? '').trim() : '';
    const alamat = alamatIdx >= 0 ? String(cols[alamatIdx] ?? '').trim() : '';
    totalDataRows++;

    // Never auto-generate customer numbers! Skip & report rows with empty Nomor Pelanggan.
    if (!noMeter) {
      failed.push({
        excelRowNumber,
        noMeter: '',
        nama,
        reason: 'Kolom "Nomor Pelanggan" kosong.',
      });
      continue;
    }

    const codeKey = normalizeCustomerCodeKey(noMeter);
    const prevExcelRow = seenKeys.get(codeKey);
    if (prevExcelRow !== undefined) {
      failed.push({
        excelRowNumber,
        noMeter,
        nama,
        reason: `Nomor pelanggan "${noMeter}" duplikat di file Excel (sama dengan baris ${prevExcelRow}).`,
      });
      continue;
    }
    seenKeys.set(codeKey, excelRowNumber);

    const meterAwal =
      awalIdx >= 0
        ? Math.max(0, Number(String(cols[awalIdx] ?? '0').replace(/[^\d.-]/g, '')) || 0)
        : 0;
    const rawAkhir = akhirIdx >= 0 ? String(cols[akhirIdx] ?? '').trim() : '';
    const parsedAkhir = rawAkhir ? Number(rawAkhir.replace(/[^\d.-]/g, '')) : NaN;
    const meterAkhir =
      rawAkhir !== '' && Number.isFinite(parsedAkhir) ? Math.max(0, parsedAkhir) : null;
    const harga =
      hargaIdx >= 0
        ? Math.max(
            0,
            Number(String(cols[hargaIdx] ?? '').replace(/[^\d.-]/g, '')) || defaultPrice
          )
        : defaultPrice;
    const telatBulan =
      telatIdx >= 0
        ? Math.max(
            0,
            Math.floor(Number(String(cols[telatIdx] ?? '0').replace(/[^\d.-]/g, '')) || 0)
          )
        : 0;
    const rawStatus = statusIdx >= 0 ? String(cols[statusIdx] ?? '').toLowerCase() : '';
    const status: PaymentStatus =
      rawStatus.includes('lunas') && !rawStatus.includes('belum')
        ? 'Lunas'
        : 'Belum Lunas';
    const periode =
      periodeIdx >= 0 && cols[periodeIdx]
        ? String(cols[periodeIdx]).trim()
        : defaultPeriode;
    const noWa = waIdx >= 0 ? String(cols[waIdx] ?? '').trim() : '';

    records.push({
      sheetRowNumber: seq + 1,
      no: noIdx >= 0 ? Number(String(cols[noIdx] ?? '').replace(/[^\d]/g, '')) || seq : seq,
      noMeter,
      nama,
      alamat,
      noWa,
      meterAwal,
      meterAkhir,
      harga,
      telatBulan,
      status,
      periode,
    });
    seq++;
  }

  return {
    rows: records,
    failed,
    presentColumns,
    missingNoMeterHeader: false,
    totalDataRows,
  };
}

export function parseCsvToImportResult(
  csvText: string,
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  defaultPeriode = getCurrentIndonesianPeriode()
): ExcelImportResult {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rawLines = cleanText.split(/\r?\n/);
  const nonEmptyLines = rawLines.filter((l) => l.trim() !== '');

  if (nonEmptyLines.length < 2) {
    return {
      rows: [],
      failed: [],
      presentColumns: {
        no: false,
        nama: false,
        alamat: false,
        noWa: false,
        meterAwal: false,
        meterAkhir: false,
        harga: false,
        telatBulan: false,
        status: false,
        periode: false,
      },
      missingNoMeterHeader: false,
      totalDataRows: 0,
    };
  }

  const firstLine = nonEmptyLines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0)
      ? ';'
      : ',';

  const matrix = rawLines.map((line) => (line.trim() ? splitCsvLine(line, delimiter) : []));
  return mapSheetMatrixToImportResult(matrix, defaultPrice, defaultPeriode);
}

export function parseCsvToMeterRows(
  csvText: string,
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  defaultPeriode = getCurrentIndonesianPeriode()
): MeterRecord[] {
  return parseCsvToImportResult(csvText, defaultPrice, defaultPeriode).rows;
}

export async function parseExcelFileToImportResult(
  file: File,
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  defaultPeriode = getCurrentIndonesianPeriode()
): Promise<ExcelImportResult> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv')) {
    const text = await file.text();
    return parseCsvToImportResult(text, defaultPrice, defaultPeriode);
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return {
      rows: [],
      failed: [],
      presentColumns: {
        no: false,
        nama: false,
        alamat: false,
        noWa: false,
        meterAwal: false,
        meterAkhir: false,
        harga: false,
        telatBulan: false,
        status: false,
        periode: false,
      },
      missingNoMeterHeader: false,
      totalDataRows: 0,
    };
  }

  const sheet = workbook.Sheets[firstSheetName];
  // raw: false keeps exact formatted text (letters, dots, leading zeros like "A.001")
  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
  });

  const matrix: string[][] = rawMatrix.map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
  );
  return mapSheetMatrixToImportResult(matrix, defaultPrice, defaultPeriode);
}

export async function parseExcelFileToMeterRows(
  file: File,
  defaultPrice = DEFAULT_TIER_TARIFF.tier1Price,
  defaultPeriode = getCurrentIndonesianPeriode()
): Promise<MeterRecord[]> {
  const res = await parseExcelFileToImportResult(file, defaultPrice, defaultPeriode);
  return res.rows;
}


