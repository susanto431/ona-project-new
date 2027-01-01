/**
 * Draf kalimat hipotesis awal (E5) dari angka agregat tanpa nama. Pola kalimat mengikuti papan MVP-E5 (T1–T5).
 * Nama orang tidak pernah masuk teks; untuk "bertumpu pada sedikit orang" draf menyebut jumlah penjembatan
 * (hanya dibaca tim analis), dan teks terbit mengganti jumlah itu dengan "sedikit orang" (keputusan G2-7).
 */
import type { HasilAnalisis, HipotesisAwal } from '../../analisis';
import type { IsiTemuan } from '../../db/schema';

export type InfoUnit = { id: string; nama: string; jenis: 'division' | 'department'; indukId: string | null };

const angka = (x: number | null | undefined, d = 1) =>
  x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
const persen = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : `${Math.round(x * 100)}%`);

/** Jenis temuan di tabel findings.kind. */
export const JENIS_TEMUAN: Record<HipotesisAwal['jenis'], string> = {
  silo: 'antardivisi',
  penyaring_ke_luar: 'antardivisi',
  keterasingan: 'antardivisi',
  sedikit_orang: 'orang_kunci',
  pusat_informasi: 'pusat_informasi',
  kurang_terhubung: 'antarcabang',
};

const AREA: Record<string, string> = { antardivisi: 'Antardivisi', orang_kunci: 'Orang kunci', pusat_informasi: 'Antardivisi', antarcabang: 'Antarcabang' };

export function areaTemuan(h: HipotesisAwal): string {
  return `${AREA[JENIS_TEMUAN[h.jenis]]} · ${h.labelJaringan}`;
}

export function susunTeks(h: HipotesisAwal, hasil: HasilAnalisis, unit: Map<string, InfoUnit>, sifat: Map<string, { kepala: string | null; status: string | null }>): IsiTemuan {
  const nama = (id: string) => (id.startsWith('cabang:') ? id.slice(7) : (unit.get(id)?.nama ?? id));
  const lengkap = (id: string) => {
    const u = unit.get(id);
    if (!u) return nama(id);
    if (u.jenis === 'department') return `departemen ${u.nama}${u.indukId ? ` (Divisi ${nama(u.indukId)})` : ''}`;
    return `Divisi ${u.nama}`;
  };
  const singkat = (id: string) => {
    const u = unit.get(id);
    if (u?.jenis === 'department' && u.indukId) return `${u.nama} (${nama(u.indukId)})`;
    return nama(id);
  };
  const a = h.angka;
  const J = h.labelJaringan;
  const U = nama(h.kelompok[0]);

  switch (h.jenis) {
    case 'silo': {
      const div = hasil.jaringan.find((j) => j.kunci === h.jaringan)?.perDivisi.find((d) => d.divisiId === h.kelompok[0]);
      const label = !!div?.silo.labelSilo;
      const s = sifat.get(h.kelompok[0]);
      const sifatTeks =
        label && s
          ? s.status === 'diisi_analis' || s.status === 'direvisi_analis'
            ? ` Sifat kerja ${U} "saling bergantung dengan divisi lain" diisi tim analis.`
            : ` Sifat kerja ${U} "saling bergantung dengan divisi lain" sudah dikonfirmasi${s.kepala ? ` ${s.kepala}` : ''}.`
          : '';
      return {
        judul: label ? `${U} cenderung tertutup ke luar kelompoknya di ${J}` : `${U} lebih rapat ke dalam di ${J}`,
        apa:
          `Anggota ${U} saling berhubungan lebih rapat di dalam divisi (kerapatan interaksi dalam divisi ${angka(a.kerapatanDalam, 2)}, median ${angka(a.medianKerapatan, 2)}), ` +
          `dengan hubungan ke luar ${angka(a.keLuarPerAnggota)} per anggota (median ${angka(a.medianKeLuar)}). Pola ini muncul di ${h.caraTerpenuhi} dari 3 cara uji.${sifatTeks}`,
        arti: `Beban kerja di ${U} tinggi, atau belum ada forum atau penanggung jawab untuk berbagi informasi dengan divisi lain.`,
        pertanyaan: [
          'Saat butuh informasi dari divisi lain, ke mana biasanya Anda bertanya, dan apa yang membuatnya sulit?',
          `Informasi apa dari ${U} yang paling sering ditunggu divisi lain?`,
          `Forum atau rapat apa yang saat ini mempertemukan ${U} dengan divisi lain?`,
        ],
      };
    }
    case 'penyaring_ke_luar':
      return {
        judul: `${U}: hubungan ke luar di bawah median (hipotesis awal)`,
        apa:
          `Hubungan ke luar ${U} ${angka(a.keLuarPerAnggota)} per anggota (median ${angka(a.medianKeLuar)}). Kerapatan interaksi dalam divisi ${angka(a.kerapatanDalam, 2)} (median ${angka(a.medianKerapatan, 2)}). ` +
          `Tidak memenuhi satu pun dari 3 cara uji kecenderungan tertutup ke luar${h.lolosPermutasi === false ? ', dan uji permutasi menunjukkan pola ini tidak berbeda dari acak' : ''}.`,
        arti: `Draf: ${U} bekerja terpisah dari divisi lain.`,
        pertanyaan: [`Draf: Mengapa ${U} jarang berhubungan dengan divisi lain?`],
      };
    case 'sedikit_orang': {
      const [ua, ub] = h.kelompok;
      const p = typeof a.porsi === 'number' ? a.porsi : null;
      const n = a.jumlahOrang ?? h.orangKunci.length;
      return {
        judul: `${singkat(ua)} bertumpu pada ${n} penjembatan ke ${nama(ub)}`,
        apa: `${persen(p)} hubungan ${J} antara ${lengkap(ua)} dan ${lengkap(ub)} melewati ${n} orang. Sisanya, ${p === null ? '–' : `${100 - Math.round(p * 100)}%`}, tersebar pada orang lain.`,
        arti: `Pengetahuan koordinasi ${nama(ua)}–${nama(ub)} terkumpul pada sedikit orang; bila mereka cuti, pekerjaan bisa tersendat.`,
        pertanyaan: [
          `Bila Anda butuh bantuan atau informasi dari ${nama(ua)}, siapa yang Anda hubungi, dan apa yang terjadi bila orang itu tidak ada?`,
          `Apakah ada prosedur atau penanggung jawab cadangan untuk koordinasi ${nama(ua)}–${nama(ub)}?`,
          'Pekerjaan apa yang tertunda saat orang yang biasa dihubungi sedang cuti?',
        ],
        pembaca: {
          terbit: { judul: `${singkat(ua)} bertumpu pada sedikit orang untuk berkoordinasi dengan ${nama(ub)}` },
        },
      };
    }
    case 'pusat_informasi':
      return {
        judul: h.jaringan === 'informasi' ? `${U} menjadi pusat informasi lintas divisi` : `${U} menjadi rujukan lintas divisi di ${J}`,
        apa:
          `${persen(a.porsiSebutan)} sebutan ${J} dari divisi lain mengarah ke ${U}, padahal ${U} hanya ${persen(a.porsiPegawai)} pegawai. ` +
          `Di dalam ${U}, ${a.jumlahTeratas ?? h.orangKunci.length} orang menerima ${persen(a.konsentrasiTeratas)} dari sebutan itu.`,
        arti: `${U} menjadi rujukan utama divisi lain, dan beban itu bertumpu pada sedikit orang. Bila permintaan terus naik, ada risiko beban berlebih dan antrean bantuan.`,
        pertanyaan: [
          `Permintaan apa dari divisi lain yang paling sering masuk ke ${U}?`,
          `Bagaimana permintaan itu dibagi di dalam ${U} saat ini?`,
          'Informasi apa yang bisa didokumentasikan agar divisi lain bisa mencarinya sendiri?',
        ],
      };
    case 'kurang_terhubung':
      return {
        judul: `Cabang ${U} kurang terhubung di ${J}`,
        apa: `Pegawai di Cabang ${U} rata-rata menerima ${angka(a.rataDariLuar)} sebutan ${J} dari rekan di luar cabangnya. Pegawai di cabang lain menerima ${angka(a.rataCabangLain)}.`,
        arti:
          `Jarak dan sedikitnya forum bersama membuat pegawai ${U} jarang terhubung dengan cabang lain.` +
          (h.keyakinan.dugaan ? ` Ini dugaan: data ${U} terkena catatan uji kualitas, sehingga kategorinya bisa berubah.` : ''),
        pertanyaan: [
          `Saat menghadapi masalah kerja yang sulit, kepada siapa pegawai di ${U} biasanya bertanya, dan apakah pernah ke cabang lain?`,
          `Forum atau saluran apa yang mempertemukan pegawai ${U} dengan rekan di cabang lain?`,
          'Apa yang membuat meminta saran ke cabang lain terasa sulit atau tidak perlu?',
        ],
      };
    case 'keterasingan':
      return {
        judul: `Sebagian anggota ${U} jarang disebut rekan di ${J}`,
        apa: `${a.tanpaSebutan ?? '–'} dari ${a.anggotaDihitung ?? '–'} anggota ${U} tidak disebut rekan mana pun di ${J} (${persen(a.porsiTanpaSebutan)}), lebih banyak daripada pola acak (${persen(a.peluangAcak)}). Pegawai baru tidak dihitung.`,
        arti: `Tugas lapangan, jadwal kerja berbeda, atau peran yang jarang bersinggungan dengan orang lain bisa membuat sebagian anggota ${U} jarang disebut.`,
        pertanyaan: [
          `Siapa saja di ${U} yang pekerjaannya jarang bersinggungan dengan rekan lain, dan mengapa?`,
          `Apa yang bisa membantu anggota ${U} lebih mudah meminta bantuan rekan?`,
        ],
      };
  }
}
