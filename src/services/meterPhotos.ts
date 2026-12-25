import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { toSafePeriodId } from './tenantCloud';

export interface CompressedMeterPhoto {
  photoDataUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export interface StoredMeterPhoto extends CompressedMeterPhoto {
  photoId: string;
  tenantId: string;
  periodeName: string;
  noMeter: string;
  capturedAtMs: number;
  capturedBy: string;
}

const LOCAL_PHOTO_STORAGE_KEY = 'pamsimas_meter_photos_v1';
const MAX_DATA_URL_LENGTH = 175000; // Strictly under firestore.rules limit (180000)

export function toSafeMeterPhotoId(periodeName: string, noMeter: string): string {
  const safeP = toSafePeriodId(periodeName).slice(0, 48);
  const safeM =
    String(noMeter || 'row')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48) || 'ROW';
  return `photo_${safeP}_${safeM}`.slice(0, 128);
}

export function formatPhotoSizeKb(sizeBytes: number): string {
  const kb = Math.max(1, Math.round(sizeBytes / 1024));
  return `${kb} KB`;
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return Math.floor((b64.length * 3) / 4);
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file foto.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.onload = () => resolve(img);
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes and compresses a camera/gallery image into a crisp JPEG data URL
 * guaranteed to fit inside a dedicated Firestore meterPhotos document.
 */
export async function compressMeterPhotoFile(file: File): Promise<CompressedMeterPhoto> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (JPG, PNG, atau foto kamera).');
  }

  const img = await loadImageFromFile(file);
  const maxDimensions = [760, 640, 520, 420];
  const qualities = [0.68, 0.56, 0.44, 0.34];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Perangkat tidak mendukung pemrosesan foto.');
  }

  for (const maxDim of maxDimensions) {
    const ratio = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * ratio));
    const height = Math.max(1, Math.round(img.height * ratio));
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of qualities) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= MAX_DATA_URL_LENGTH) {
        return {
          photoDataUrl: dataUrl,
          sizeBytes: estimateBase64Bytes(dataUrl),
          width,
          height,
        };
      }
    }
  }

  throw new Error('Ukuran foto masih terlalu besar setelah dikompres. Coba ambil ulang lebih dekat.');
}

function readLocalPhotoMap(): Record<string, StoredMeterPhoto> {
  try {
    const raw = window.localStorage.getItem(LOCAL_PHOTO_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredMeterPhoto>) : {};
  } catch {
    return {};
  }
}

function writeLocalPhotoMap(map: Record<string, StoredMeterPhoto>): void {
  try {
    window.localStorage.setItem(LOCAL_PHOTO_STORAGE_KEY, JSON.stringify(map));
  } catch {
    throw new Error('Penyimpanan lokal perangkat penuh untuk menyimpan foto tambahan.');
  }
}

export async function saveMeterPhoto(
  tenantId: string | null | undefined,
  periodeName: string,
  noMeter: string,
  compressed: CompressedMeterPhoto,
  capturedBy: string
): Promise<StoredMeterPhoto> {
  const cleanPeriode = String(periodeName || '').trim().slice(0, 60);
  const cleanNoMeter = String(noMeter || '').trim().slice(0, 40);
  const cleanActor = String(capturedBy || 'Petugas').trim().slice(0, 120);
  const photoId = toSafeMeterPhotoId(cleanPeriode, cleanNoMeter);
  const capturedAtMs = Date.now();

  if (!tenantId) {
    const localPhoto: StoredMeterPhoto = {
      photoId,
      tenantId: 'local',
      periodeName: cleanPeriode,
      noMeter: cleanNoMeter,
      photoDataUrl: compressed.photoDataUrl,
      sizeBytes: compressed.sizeBytes,
      width: compressed.width,
      height: compressed.height,
      capturedAtMs,
      capturedBy: cleanActor,
    };
    const map = readLocalPhotoMap();
    map[photoId] = localPhoto;
    writeLocalPhotoMap(map);
    return localPhoto;
  }

  const path = `tenants/${tenantId}/meterPhotos/${photoId}`;
  const docRef = doc(db, 'tenants', tenantId, 'meterPhotos', photoId);

  try {
    await setDoc(docRef, {
      photoId,
      tenantId,
      periodeName: cleanPeriode,
      noMeter: cleanNoMeter,
      photoDataUrl: compressed.photoDataUrl,
      sizeBytes: compressed.sizeBytes,
      width: compressed.width,
      height: compressed.height,
      capturedAtMs,
      capturedBy: cleanActor,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  return {
    photoId,
    tenantId,
    periodeName: cleanPeriode,
    noMeter: cleanNoMeter,
    photoDataUrl: compressed.photoDataUrl,
    sizeBytes: compressed.sizeBytes,
    width: compressed.width,
    height: compressed.height,
    capturedAtMs,
    capturedBy: cleanActor,
  };
}

export async function getMeterPhoto(
  tenantId: string | null | undefined,
  periodeName: string,
  noMeter: string
): Promise<StoredMeterPhoto | null> {
  const photoId = toSafeMeterPhotoId(periodeName, noMeter);
  if (!tenantId) {
    const map = readLocalPhotoMap();
    return map[photoId] || null;
  }

  const path = `tenants/${tenantId}/meterPhotos/${photoId}`;
  const docRef = doc(db, 'tenants', tenantId, 'meterPhotos', photoId);
  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) return null;
    const data = snap.data();
    if (typeof data.photoDataUrl !== 'string' || !data.photoDataUrl) return null;
    return {
      photoId: String(data.photoId || photoId),
      tenantId: String(data.tenantId || tenantId),
      periodeName: String(data.periodeName || periodeName),
      noMeter: String(data.noMeter || noMeter),
      photoDataUrl: data.photoDataUrl,
      sizeBytes: Number(data.sizeBytes) || estimateBase64Bytes(data.photoDataUrl),
      width: Number(data.width) || 0,
      height: Number(data.height) || 0,
      capturedAtMs: Number(data.capturedAtMs) || 0,
      capturedBy: String(data.capturedBy || 'Petugas'),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function deleteMeterPhoto(
  tenantId: string | null | undefined,
  periodeName: string,
  noMeter: string
): Promise<void> {
  const photoId = toSafeMeterPhotoId(periodeName, noMeter);
  if (!tenantId) {
    const map = readLocalPhotoMap();
    if (photoId in map) {
      delete map[photoId];
      writeLocalPhotoMap(map);
    }
    return;
  }

  const path = `tenants/${tenantId}/meterPhotos/${photoId}`;
  const docRef = doc(db, 'tenants', tenantId, 'meterPhotos', photoId);
  try {
    await deleteDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
