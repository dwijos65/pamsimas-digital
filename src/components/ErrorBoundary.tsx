import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Unhandled application error:', error);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendlyDetail =
      'Terjadi kendala tak terduga saat memuat data. Silakan muat ulang halaman.';
    try {
      const parsed = JSON.parse(this.state.errorMessage);
      if (parsed && typeof parsed.error === 'string') {
        if (parsed.error.toLowerCase().includes('permission')) {
          friendlyDetail =
            'Akses database ditolak atau ruang kerja Anda sedang dinonaktifkan oleh penjual.';
        } else if (parsed.error.toLowerCase().includes('quota')) {
          friendlyDetail =
            'Batas pemakaian harian database cloud telah tercapai. Kuota akan pulih otomatis besok.';
        } else {
          friendlyDetail = parsed.error;
        }
      }
    } catch {
      if (this.state.errorMessage) {
        friendlyDetail = this.state.errorMessage;
      }
    }

    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-slate-100 p-4">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Gangguan Memuat Aplikasi
              </h1>
              <p className="mt-1 text-sm text-slate-600">{friendlyDetail}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={this.handleReload}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-800"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Muat Ulang Halaman</span>
          </button>
        </div>
      </div>
    );
  }
}
