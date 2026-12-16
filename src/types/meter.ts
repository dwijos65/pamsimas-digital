export type PaymentStatus = 'Belum Lunas' | 'Lunas';

export interface TierTariffConfig {
  tier1Limit: number;
  tier1Price: number;
  tier2Price: number;
}

export type FineStartTiming = 'this_month' | 'next_month';

export interface FineConfig {
  baseFine: number;
  startTiming?: FineStartTiming;
  startDay?: number;
  effectiveStartDate?: string;
}

export interface AdminFeeConfig {
  monthlyAdminFee: number;
}

export interface MeterRecord {
  /** 1-based row index inside the Google Sheet (row 2 = first customer) */
  sheetRowNumber: number;
  no: number;
  noMeter: string;
  nama: string;
  alamat: string;
  noWa: string;
  meterAwal: number;
  meterAkhir: number | null;
  harga: number;
  telatBulan: number;
  status: PaymentStatus;
  periode: string;
}

export interface ComputedMeterRow extends MeterRecord {
  pemakaian: number;
  tier1Usage: number;
  tier1Amount: number;
  tier2Usage: number;
  tier2Amount: number;
  tagihanAir: number;
  biayaAdmin: number;
  denda: number;
  dendaBreakdown: string;
  /** Total yang harus dibayar = tagihanAir + biayaAdmin + denda */
  tagihan: number;
  hasError: boolean;
  isRecorded: boolean;
  isDirty: boolean;
}

export interface SheetMetadata {
  spreadsheetId: string;
  title: string;
  sheets: Array<{
    sheetId: number;
    title: string;
    rowCount: number;
    columnCount: number;
  }>;
}

export interface ColumnMapping {
  noCol: number;
  noMeterCol: number;
  namaCol: number;
  alamatCol: number;
  meterAwalCol: number;
  meterAkhirCol: number;
  pemakaianCol: number;
  hargaCol: number;
  tagihanCol: number;
  telatCol: number;
  dendaCol: number;
  totalBayarCol: number;
  statusCol: number;
  periodeCol: number;
  noWaCol: number;
}

export interface PublicBillSnapshot {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
  periode: string;
  updatedAt: string;
  records: Array<{
    no: number;
    noMeter: string;
    nama: string;
    alamat: string;
    noWa?: string;
    meterAwal: number;
    meterAkhir: number | null;
    pemakaian: number;
    harga: number;
    tagihanAir: number;
    biayaAdmin?: number;
    telatBulan: number;
    denda: number;
    tagihan: number;
    status: PaymentStatus;
    periode: string;
  }>;
}

export interface SandboxDataset {
  title: string;
  periodes: string[];
  activePeriode: string;
  sheetsByName: Record<string, MeterRecord[]>;
  fineConfig?: FineConfig;
}

